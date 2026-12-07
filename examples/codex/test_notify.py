import json
from contextlib import closing
import os
import sqlite3
from pathlib import Path
import tempfile
import unittest
from unittest.mock import MagicMock, patch
from types import SimpleNamespace
import notify

THREAD = '11111111-1111-4111-8111-111111111111'
PAYLOAD = {'session_id': THREAD, 'cwd': '/test/work', 'hook_event_name': 'Stop'}


class RoutingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.home_patch = patch.object(notify, 'HOME', self.root / '.codex')
        self.home_patch.start()
        self.addCleanup(self.home_patch.stop)
        self.addCleanup(self.tmp.cleanup)

    def test_desktop_runtime_overrides_vscode_creation_origin(self):
        target = notify.destination(PAYLOAD, {'originator': 'codex_vscode'},
                                    {'CODEX_INTERNAL_ORIGINATOR_OVERRIDE': 'codex_work_desktop'})
        self.assertEqual(target['app'], 'work')

    def test_local_desktop_environment_alias(self):
        self.assertEqual(notify.destination(PAYLOAD, {}, {'CODEX_INTERNAL_ORIGINATOR_OVERRIDE': 'Codex Desktop'})['app'], 'work')

    def test_saved_work_origin_survives_shared_ide_server_environment(self):
        self.assertEqual(notify.destination(PAYLOAD, {'originator': 'codex_work_desktop'},
                                           {'CODEX_INTERNAL_ORIGINATOR_OVERRIDE': 'codex_vscode'})['app'], 'work')

    def test_vscode_session(self):
        self.assertEqual(notify.destination(PAYLOAD, {'originator': 'codex_vscode'}, {})['app'], 'vscode')

    def test_no_guess_when_origin_is_unknown(self):
        with self.assertRaises(ValueError):
            notify.destination(PAYLOAD, {}, {})

    def test_per_thread_override_for_chat_moved_between_clients(self):
        p = notify.HOME / 'hooks/notification-routing.json'
        p.parent.mkdir(parents=True)
        p.write_text(json.dumps({'threads': {THREAD: {'app': 'work', 'host_id': 'remote-control:env_test'}}}))
        target = notify.destination(PAYLOAD, {'originator': 'codex_vscode'}, {})
        self.assertEqual(target, {'app': 'work', 'thread_id': THREAD, 'host_id': 'remote-control:env_test'})

    def test_native_work_uses_bundled_binary_and_specific_chat_not_activate(self):
        with patch.object(notify, 'bundled_notifier', return_value='/extension/bundled/terminal-notifier'):
            argv = notify.native_work_notification({'app': 'work', 'thread_id': THREAD}, 'Codex: Finished', 'work')
        self.assertEqual(argv[0], '/extension/bundled/terminal-notifier')
        self.assertEqual(argv[argv.index('-json') + 1], 'true')
        self.assertEqual(argv[argv.index('-timeout') + 1], '0')
        self.assertNotIn('-open', argv)  # The worker handles both body and Show.
        self.assertNotIn('-activate', argv)
        self.assertNotIn('-sender', argv)
        self.assertFalse(any('homebrew' in s for s in argv))

    def test_body_and_show_clicks_open_the_exact_work_conversation(self):
        request = {'target': {'app': 'work', 'thread_id': THREAD}, 'title': 'Done', 'message': 'work'}
        for activation in ['contentsClicked', 'actionClicked']:
            with self.subTest(activation=activation), patch.object(notify, 'bundled_notifier', return_value='/extension/notifier'), patch.object(notify.subprocess, 'run', side_effect=[
                SimpleNamespace(returncode=0, stdout=json.dumps({'activationType': activation, 'activationValue': 'Show'})),
                SimpleNamespace(returncode=0),
            ]) as run:
                notify.work_notification_worker(request)
                self.assertNotIn('timeout', run.call_args_list[0].kwargs)
                self.assertEqual(run.call_args_list[1].args[0], ['/usr/bin/open', '-b', 'com.openai.codex', f'codex://threads/{THREAD}'])
                self.assertNotIn('shell', run.call_args_list[1].kwargs)

    def test_dismissal_and_timeout_never_open_work(self):
        for activation in ['closed', 'timeout', 'none', 'replied']:
            with self.subTest(activation=activation), patch.object(notify, 'bundled_notifier', return_value='/extension/notifier'), patch.object(notify.subprocess, 'run', return_value=SimpleNamespace(returncode=0, stdout=json.dumps({'activationType': activation}))) as run:
                notify.work_notification_worker({'target': {'app': 'work', 'thread_id': THREAD}, 'title': 'Done', 'message': 'work'})
                self.assertEqual(run.call_count, 1)

    def test_separate_notifications_can_each_open_work(self):
        with patch.object(notify, 'bundled_notifier', return_value='/extension/notifier'), patch.object(notify.subprocess, 'run', side_effect=[
            SimpleNamespace(returncode=0, stdout='{"activationType":"contentsClicked"}'), SimpleNamespace(returncode=0),
            SimpleNamespace(returncode=0, stdout='{"activationType":"actionClicked"}'), SimpleNamespace(returncode=0),
        ]) as run:
            for title in ['First', 'Second']:
                notify.work_notification_worker({'target': {'app': 'work', 'thread_id': THREAD}, 'title': title, 'message': 'work'})
            self.assertEqual(run.call_count, 4)
            first, second = run.call_args_list[0].args[0], run.call_args_list[2].args[0]
            self.assertNotEqual(first[first.index('-group')+1], second[second.index('-group')+1])

    def test_worker_rejects_arbitrary_destinations_before_launching(self):
        with patch.object(notify.subprocess, 'run') as run, self.assertRaises(ValueError):
            notify.work_notification_worker({'target': {'app': 'work', 'thread_id': 'https://example.com'}, 'title': 'Done', 'message': 'work'})
        run.assert_not_called()

    def test_helper_error_never_opens_work(self):
        with patch.object(notify, 'bundled_notifier', return_value='/extension/notifier'), patch.object(notify.subprocess, 'run', return_value=SimpleNamespace(returncode=1, stdout='')) as run:
            notify.work_notification_worker({'target': {'app': 'work', 'thread_id': THREAD}, 'title': 'Done', 'message': 'work'})
            self.assertEqual(run.call_count, 1)

    def test_pid_registry_wins_over_other_windows_global_file(self):
        root = self.root / '.remote-notifier'
        (root / 'sessions').mkdir(parents=True)
        (root / 'sessions/42.json').write_text(json.dumps({'pid': 42, 'port': 1234, 'token': 'correct'}))
        (root / 'session.json').write_text(json.dumps({'pid': 99, 'port': 9999, 'token': 'wrong'}))
        with patch.object(Path, 'home', return_value=self.root):
            endpoint = notify.session_endpoint({'app': 'vscode'}, '/test/work', {}, [12, 42, 1])
        self.assertEqual(endpoint['token'], 'correct')

    def test_vscode_never_falls_back_to_other_window(self):
        root = self.root / '.remote-notifier'
        root.mkdir()
        (root / 'session.json').write_text(json.dumps({'pid': 99, 'port': 9999, 'token': 'wrong'}))
        with patch.object(Path, 'home', return_value=self.root), self.assertRaises(ValueError):
            notify.session_endpoint({'app': 'vscode'}, '/test/work', {}, [12, 42])

    def test_invalid_session_never_launches_anything(self):
        with patch.object(notify.subprocess, 'Popen') as launch:
            with self.assertRaises(ValueError):
                notify.dispatch({**PAYLOAD, 'session_id': 'x; malicious command'})
            launch.assert_not_called()

    def test_dismissal_does_not_need_a_hook_callback_shell(self):
        # Constructing a notification must not open the app before a click.
        with patch.object(notify, 'metadata', return_value={}), patch.dict(os.environ, {'CODEX_NOTIFICATION_APP': 'work'}), patch.object(notify.sys, 'platform', 'darwin'), patch.object(notify, 'bundled_notifier', return_value='/extension/notifier'):
            result = notify.dispatch(PAYLOAD, dry_run=True)
        self.assertEqual(result['transport'], 'bundled-notifier')
        self.assertEqual(result['argv'][0], '/extension/notifier')


class TitleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.home_patch = patch.object(notify, 'HOME', self.root / '.codex')
        self.home_patch.start()
        self.addCleanup(self.home_patch.stop)
        self.addCleanup(self.tmp.cleanup)
        notify.HOME.mkdir()

    def database(self, name='Conversation title', title='Original prompt', legacy=False):
        with closing(sqlite3.connect(notify.HOME / 'state_5.sqlite')) as db, db:
            db.execute('CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT' + ('' if legacy else ', name TEXT') + ')')
            if legacy:
                db.execute('INSERT INTO threads VALUES (?, ?)', (THREAD, title))
            else:
                db.execute('INSERT INTO threads VALUES (?, ?, ?)', (THREAD, title, name))

    def index(self, entries):
        (notify.HOME / 'session_index.jsonl').write_text('\n'.join(json.dumps(entry) for entry in entries) + '\n')

    def test_saved_name_wins_over_original_prompt_and_old_index_name(self):
        self.database(name='Renamed conversation')
        self.index([{'id': THREAD, 'thread_name': 'Old name'}])
        self.assertEqual(notify.conversation_title(THREAD), 'Renamed conversation')

    def test_renames_are_read_at_each_notification(self):
        self.database(name='Before rename')
        self.assertEqual(notify.conversation_title(THREAD), 'Before rename')
        with closing(sqlite3.connect(notify.HOME / 'state_5.sqlite')) as db, db:
            db.execute('UPDATE threads SET name=? WHERE id=?', ('After rename', THREAD))
        self.assertEqual(notify.conversation_title(THREAD), 'After rename')

    def test_older_schema_uses_latest_matching_index_name(self):
        self.database(legacy=True)
        self.index([
            {'id': THREAD, 'thread_name': 'First name'},
            {'id': '22222222-2222-4222-8222-222222222222', 'thread_name': 'Other conversation'},
            {'id': THREAD, 'thread_name': 'Latest name'},
        ])
        with (notify.HOME / 'session_index.jsonl').open('a') as index:
            index.write('malformed ' + THREAD + '\n')
        self.assertEqual(notify.conversation_title(THREAD), 'Latest name')

    def test_legacy_title_is_available_without_a_name_or_index(self):
        self.database(title='Legacy conversation', legacy=True)
        self.assertEqual(notify.conversation_title(THREAD), 'Legacy conversation')

    def test_custom_codex_home_with_uri_characters(self):
        with patch.object(notify, 'HOME', self.root / 'custom #home?'):
            notify.HOME.mkdir()
            self.database(name='Custom home conversation')
            self.assertEqual(notify.conversation_title(THREAD), 'Custom home conversation')

    def test_no_cross_conversation_title_or_database_creation(self):
        self.index([{'id': 'different', 'thread_name': THREAD}])
        self.assertIsNone(notify.conversation_title(THREAD))
        self.assertFalse((notify.HOME / 'state_5.sqlite').exists())
        self.database()
        self.assertIsNone(notify.conversation_title('22222222-2222-4222-8222-222222222222'))

    def test_missing_corrupt_or_busy_database_does_not_block_notifications(self):
        self.assertIsNone(notify.conversation_title(THREAD))
        (notify.HOME / 'state_5.sqlite').write_bytes(b'not a database')
        self.index([{'id': THREAD, 'thread_name': 'Indexed title'}])
        self.assertEqual(notify.conversation_title(THREAD), 'Indexed title')
        with patch.object(notify.sqlite3, 'connect', side_effect=sqlite3.OperationalError('database is locked')):
            self.assertEqual(notify.conversation_title(THREAD), 'Indexed title')

    def test_unicode_controls_multiline_and_long_titles(self):
        self.assertEqual(notify.clean_title('  中文 🔔\nSecond\tline\x00 '), '中文 🔔 Second line')
        self.assertEqual(notify.clean_title('标题' * 100), ('标题' * 100)[:159] + '…')
        for value in [None, 123, ' \n\t\x00']:
            self.assertIsNone(notify.clean_title(value))

    def test_blank_name_falls_back_and_absent_title_keeps_existing_context(self):
        self.database(name=' \n ', title='')
        with patch.object(notify.socket, 'gethostname', return_value='example.host'):
            self.assertEqual(notify.notification_message(THREAD, '/test/work'), 'example: work')

    def test_native_work_banner_receives_title_and_retains_click_target(self):
        self.database(name='Work conversation')
        worker = MagicMock()
        with patch.object(notify, 'metadata', return_value={}), patch.dict(os.environ, {'CODEX_NOTIFICATION_APP': 'work'}), patch.object(notify.sys, 'platform', 'darwin'), patch.object(notify, 'bundled_notifier', return_value='/extension/notifier'), patch.object(notify.subprocess, 'Popen', return_value=worker), patch.object(notify.socket, 'gethostname', return_value='example.host'):
            notify.dispatch(PAYLOAD)
        request = json.loads(worker.stdin.write.call_args.args[0])
        self.assertEqual(request['message'], 'Work conversation\nexample: work')
        self.assertEqual(request['title'], 'Codex: Finished')
        self.assertEqual(request['target'], {'app': 'work', 'thread_id': THREAD})
        self.assertNotIn('Work conversation', (notify.HOME / 'hooks/notification-routing.log').read_text())

    def test_router_banner_receives_same_format_for_each_event(self):
        self.database(name='SSH conversation')
        response = MagicMock()
        response.read.return_value = b'{"ok":true}'
        opener = MagicMock()
        opener.open.return_value.__enter__.return_value = response
        for event, title in notify.TITLES.items():
            with self.subTest(event=event), patch.object(notify, 'metadata', return_value={}), patch.dict(os.environ, {'CODEX_NOTIFICATION_APP': 'vscode'}), patch.object(notify, 'session_endpoint', return_value={'port': 1234, 'token': 'test-token'}), patch.object(notify, 'ancestors', return_value=[]), patch.object(notify.urllib.request, 'build_opener', return_value=opener), patch.object(notify.socket, 'gethostname', return_value='example.host'):
                notify.dispatch({**PAYLOAD, 'hook_event_name': event})
                body = json.loads(opener.open.call_args.args[0].data)
                self.assertEqual(body['message'], 'SSH conversation\nexample: work')
                self.assertEqual(body['title'], title)
                self.assertEqual(body['display_hint'], 'system')
                self.assertEqual(body['codex'], {'app': 'vscode', 'thread_id': THREAD})
        self.assertNotIn('SSH conversation', (notify.HOME / 'hooks/notification-routing.log').read_text())


if __name__ == '__main__':
    unittest.main()

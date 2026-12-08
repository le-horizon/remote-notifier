# Conversation-aware Codex notifications

This optional example routes Codex lifecycle notifications to the conversation in
VS Code or the Work desktop app. It requires Python 3 on macOS or Linux. It does
not change the extension's existing automatic tool configuration.

Banner bodies show the originating conversation's saved name first, followed by
the execution host and workspace on the next line. Names are looked up by session
ID for each notification, so renamed conversations are reflected without a
restart. The hook reads the local Codex database without writing to it, preferring
its `name` field, then the latest matching name in `session_index.jsonl`, then the
older database `title` field. These files are client implementation details; if
they are unavailable, the banner keeps the existing host/workspace text. Names
are normalized to one line and limited to 160 characters. The same text is used
for Work and VS Code notifications, including completion, approval and input
requests. Current app/window focus does not suppress notifications.

On macOS, Work notifications use the terminal-notifier bundled with the installed
Remote Notifier extension. A detached Python worker reads its JSON response and
opens the conversation for both a body click and Notification Center's Show
action. The worker is needed because terminal-notifier 1.7.2's
[`-open` handler only runs for body clicks](https://github.com/julienXX/terminal-notifier/blob/1.7.2/Terminal%20Notifier/AppDelegate.m#L417-L456).
It does not require a Homebrew notifier or a sender override.

These are hook-generated notifications. Work's built-in notifications for local
or remote chats use the app's own native notification path and do not require
this hook or a VS Code Router. The hook's remote path below still requires a
reachable Router. When a chat moves between clients, the hook's saved originator
can still refer to VS Code; see the explicit destination override below.
See the main README for [macOS banner suppression and a native Work remote
notification test](../../README.md#macos-accepts-a-notification-but-shows-no-banner).

The hook prefixes native title/message arguments with the helper's transport
escape. terminal-notifier 1.7.2 reads these through `NSUserDefaults`, which can
misread names beginning with `[` (for example, `[Codex] My chat`) as property-list
syntax. The helper removes the escape before display. This preserves the title,
Unicode and line breaks; it does not change the banner layout. macOS regression
tests exercise the real Foundation parser without posting notifications.

IDE and remote notifications use the existing authenticated Router HTTP endpoint
and an optional destination field:

```json
{
  "title": "Codex: Finished",
  "message": "Task completed",
  "display_hint": "system",
  "codex": {
    "app": "vscode",
    "thread_id": "11111111-1111-4111-8111-111111111111"
  }
}
```

For `app: "vscode"`, the main extension focuses its receiving window and opens
the Codex conversation through that window's URI handler. For `app: "work"`,
it opens the desktop app's `codex://threads/<id>` link; an optional `host_id`
selects a remote Work host. The UI presenter validates these fields and does not
accept arbitrary destinations or commands.

The Router publishes private session records at
`~/.remote-notifier/sessions/<extension-host-pid>.json`. The script matches its
ancestor extension-host PID, or uses notification credentials inherited from an
integrated terminal. It does not use another window's shared `session.json`
for an IDE notification. Reload the IDE window after updating the Router so the
record exists. The original session file and `code-notify` CLI remain available.

## Install

Copy `notify.py` to the same Codex home on each execution host:

```sh
mkdir -p "${CODEX_HOME:-$HOME/.codex}/hooks"
cp examples/codex/notify.py "${CODEX_HOME:-$HOME/.codex}/hooks/notify.py"
```

Merge these entries into `hooks.json` in that Codex home. Replace previous Codex
notification handlers to avoid duplicate banners, and preserve unrelated hooks.

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "python3 \"${CODEX_HOME:-$HOME/.codex}/hooks/notify.py\"",
            "timeout": 5,
            "async": true
          }
        ]
      }
    ],
    "PermissionRequest": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "python3 \"${CODEX_HOME:-$HOME/.codex}/hooks/notify.py\"",
            "timeout": 5,
            "async": true
          }
        ]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "(^|.*[._])request_user_input(_async)?$",
        "hooks": [
          {
            "type": "command",
            "command": "python3 \"${CODEX_HOME:-$HOME/.codex}/hooks/notify.py\"",
            "timeout": 5,
            "async": true
          }
        ]
      }
    ]
  }
}
```

[Review and trust the changed hooks](https://learn.chatgpt.com/docs/hooks#review-and-trust-hooks)
through Codex's hook review interface. Changed definitions are skipped until
trusted. Resume the conversation or restart its client if it still uses the old
configuration. The example does not alter hook trust settings.

## Routing limits and diagnostics

App detection uses the runtime originator and the session's saved originator.
Codex hooks do not identify which UI is currently viewing a shared session.
For a conversation moved between clients, set an explicit destination in
`~/.codex/hooks/notification-routing.json` (or the corresponding `CODEX_HOME`):

```json
{
  "threads": {
    "11111111-1111-4111-8111-111111111111": {
      "app": "work",
      "host_id": "remote-control:ENVIRONMENT-ID"
    }
  }
}
```

Use `"app": "vscode"` for the IDE and omit `host_id` for a local Work session.
The Work host ID is the one used by that app's remote connection. A top-level
`work_host_id` applies to Work destinations on that execution host.

Work and IDE URI formats were inspected against Work 26.1120.50957, the Codex
VS Code extension 26.930.61225, and VS Code 1.149.0. They are app-specific routes
and may need adjustment for future versions. Session transcript headers and the
optional SQLite fallback are also implementation details. If the destination
cannot be identified, the script logs the error instead of guessing a window.

Notifications have no automatic expiry. Each present Work notification has a
worker and a bundled helper process; they exit when it is opened, dismissed, or
removed from Notification Center. Opening consumes the notification. The script
logs destination IDs, click types, and errors under `hooks/notification-routing.log`,
but does not log message text or notification credentials.

For VS Code, upgraded Routers persist accepted requests during disconnection and
recover their shared outbox after a reload. The hook includes a stable retry key
and can retry a dead inherited endpoint using another upgraded Router with the
exact same client/workspace route. It does not guess from a matching folder alone.
Pre-upgrade Router/session records do not contain this identity and cannot recover
already dropped requests; upgrade and reload that window first. This queue covers
the VS Code transport, not the Work app's direct bundled-notifier path.

Run the example's tests without sending real notifications:

```sh
python3 -m unittest discover -s examples/codex -p 'test_*.py'
```

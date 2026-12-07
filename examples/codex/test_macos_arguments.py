"""Exercise the real Foundation parser without posting notifications."""
import json
import subprocess
import sys
import unittest
from unittest.mock import patch
import notify


DEFAULTS_PROBE = r'''
import ctypes, json
objc = ctypes.CDLL('/usr/lib/libobjc.A.dylib')
foundation = ctypes.CDLL('/System/Library/Frameworks/Foundation.framework/Foundation')
objc.objc_getClass.argtypes = [ctypes.c_char_p]
objc.objc_getClass.restype = ctypes.c_void_p
objc.sel_registerName.argtypes = [ctypes.c_char_p]
objc.sel_registerName.restype = ctypes.c_void_p
address = ctypes.cast(objc.objc_msgSend, ctypes.c_void_p).value
def send(obj, selector, *args):
    method = ctypes.CFUNCTYPE(ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
                             *([ctypes.c_void_p] * len(args)))(address)
    return method(obj, objc.sel_registerName(selector.encode()), *args)
pool = send(objc.objc_getClass(b'NSAutoreleasePool'), 'new')
string_class = objc.objc_getClass(b'NSString')
key = send(string_class, 'stringWithUTF8String:',
           ctypes.cast(ctypes.c_char_p(b'message'), ctypes.c_void_p))
defaults = send(objc.objc_getClass(b'NSUserDefaults'), 'standardUserDefaults')
value = send(defaults, 'objectForKey:', key)
is_string = ctypes.CFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p,
                            ctypes.c_void_p)(address)
text = None
if value and is_string(value, objc.sel_registerName(b'isKindOfClass:'), string_class):
    text = ctypes.string_at(send(value, 'UTF8String')).decode()
    # Exact SubscriptAndUnescape behavior in terminal-notifier 1.7.2:
    # https://github.com/julienXX/terminal-notifier/blob/1.7.2/Terminal%20Notifier/AppDelegate.m#L51-L60
    if text.startswith('\\'):
        text = text[1:]
print(json.dumps(text, ensure_ascii=False))
send(pool, 'drain')
'''


@unittest.skipUnless(sys.platform == 'darwin', 'Uses macOS Foundation argument parsing')
class MacOSArgumentTests(unittest.TestCase):
    def parsed_text(self, argument):
        result = subprocess.run([sys.executable, '-c', DEFAULTS_PROBE, '-message', argument],
                                capture_output=True, text=True, check=True, timeout=5)
        return json.loads(result.stdout)

    def test_raw_leading_bracket_reproduces_the_message_loss(self):
        self.assertIsNone(self.parsed_text('[Codex] Conversation\nhost: workspace'))

    def test_native_work_title_and_message_survive_the_real_argument_parser(self):
        for text in ['[Codex] Conversation\nhost: workspace', 'Ordinary conversation',
                     '(conversation)', '{conversation}', '"quoted title"',
                     '\\leading backslash', '中文 🔔\nsecond line', '123', 'true']:
            with self.subTest(text=text), patch.object(notify, 'bundled_notifier', return_value='/extension/notifier'):
                argv = notify.native_work_notification({}, text, text)
                for flag in ['-title', '-message']:
                    self.assertEqual(self.parsed_text(argv[argv.index(flag) + 1]), text)


if __name__ == '__main__':
    unittest.main()

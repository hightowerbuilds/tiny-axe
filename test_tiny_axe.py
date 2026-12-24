import asyncio
import fcntl
import json
import os
from pathlib import Path
import pty
import select
import struct
import subprocess
import tempfile
import termios
import time
import unittest
from unittest.mock import AsyncMock, patch

import tiny_axe as app

ROOT = Path(__file__).resolve().parent


class InstallerTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="Tiny Axe ")
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.command = self.home / ".local/bin/tiny-axe"
        self.env = dict(os.environ, HOME=str(self.home))

    def install(self):
        subprocess.run([ROOT / "install.sh"], cwd=self.home, env=self.env,
                       check=True, capture_output=True)

    def test_install_upgrade_and_reinstall(self):
        self.command.parent.mkdir(parents=True)
        self.command.write_text("#!/bin/sh\n# tiny-axe launcher, installed by mix\n")
        for _ in range(2):
            self.install()
            self.assertEqual(self.command.read_bytes(), (ROOT / "tiny_axe.py").read_bytes())
            result = subprocess.check_output([self.command, "--help"], cwd=self.home, env=self.env)
            self.assertIn(b"--demo", result)
        self.assertFalse((self.home / ".zshrc").exists())

    def test_different_command_is_preserved(self):
        self.command.parent.mkdir(parents=True)
        self.command.write_text("some other program")
        with self.assertRaises(subprocess.CalledProcessError):
            self.install()
        self.assertEqual(self.command.read_text(), "some other program")

    def test_incomplete_download_preserves_working_install(self):
        self.install()
        curl = self.home / "curl"
        curl.write_text("#!/bin/sh\nexit 22\n")
        curl.chmod(0o755)
        result = subprocess.run(["sh"], input=(ROOT / "install.sh").read_bytes(),
                                cwd=self.home, capture_output=True,
                                env=dict(self.env, PATH=f"{self.home}:{self.env['PATH']}"))
        self.assertEqual(result.returncode, 22)
        self.assertEqual(self.command.read_bytes(), (ROOT / "tiny_axe.py").read_bytes())
        self.assertEqual(list(self.command.parent.iterdir()), [self.command])


class PhoneTests(unittest.TestCase):
    def test_pasted_controls_never_send_even_when_fragmented(self):
        data = "\033[200~Café 界\x13\r\nGo\033[201~".encode()
        parser = app.Input()
        events = [event for byte in data for event in parser.read(bytes([byte]))]
        self.assertEqual(events, [("text", "Café 界\nGo")])

    def test_touch_targets_match_phone_and_desktop_layouts(self):
        for w, h in [(20, 10), (36, 17), (43, 40), (120, 24)]:
            chat = app.Chat(draft="hello")
            screen = app.render(chat, w, h)
            for name, label in (("rec", "REC"), ("send", "SEND")):
                x, y, dx, dy = chat.targets[name]
                self.assertIn(label, screen)
                for row in range(y, y+dy):
                    for col in range(x, x+dx):
                        self.assertEqual(chat.hit(col, row), name)
                chat.mouse(0, x, y, False)
                self.assertEqual(chat.mouse(0, x, y, True), name)
            for line in app.CSI.sub(lambda m: "\n" if m[0].endswith("H") else "", screen).splitlines():
                self.assertLessEqual(sum(map(app.cells, line)), w)

    def test_drag_and_resize_cancel_button_press(self):
        chat = app.Chat(draft="do not send", turns=[("hi", "Long answer. "*60)])
        app.render(chat, 36, 18)
        chat.mouse(0, 27, 15, False)
        chat.mouse(32, 27, 16, False)
        self.assertIsNone(chat.mouse(0, 27, 16, True))
        chat.mouse(0, 27, 17, False)
        app.render(chat, 37, 18)
        self.assertIsNone(chat.mouse(0, 27, 17, True))
        chat.move(-100)
        chat.mouse(64, 1, 3, False)
        self.assertEqual(chat.scroll, 3)
        chat.mouse(65, 1, 3, False)
        self.assertEqual(chat.scroll, 0)

    def test_draft_needs_explicit_send_and_does_not_send_twice(self):
        chat = app.Chat()
        self.assertIsNone(chat.event(("send",)))
        for event in app.Input().read(b"test\r"):
            self.assertIsNone(chat.event(event))
        self.assertEqual(chat.event(("send",)), "send")
        self.assertIsNone(chat.event(("send",)))
        chat.event(("clear",))
        self.assertEqual(chat.draft.strip(), "test")

    def test_response_starts_at_top_then_scrolls(self):
        chat = app.Chat(turns=[("Hi", "First\n" + "next\n"*25 + "Last")], new_reply=True)
        screen = app.render(chat, 32, 16)
        self.assertIn("First", screen)
        self.assertNotIn("Last", screen)
        chat.mouse(0, 1, 7, False)
        chat.mouse(32, 1, 2, False)
        self.assertLess(chat.scroll, chat.max_scroll)
        chat.move(-100)
        self.assertIn("Last", app.render(chat, 32, 16))

    def test_rex_actions(self):
        self.assertEqual(app.rex_command("rec", ""), ["rex", "do", "client.composer.open"])
        self.assertEqual(app.rex_command("edit", ""), ["rex", "do", "client.keyboard.show"])
        self.assertEqual(app.rex_command("rec", "A & B"),
                         ["rex", "open", "shortcuts://run-shortcut?name=A%20%26%20B"])

    def test_send_failure_retains_text(self):
        chat = app.Chat(draft="retry me", session="old", busy="send")
        for failure in [(1, "", "Offline"), (0, "broken", ""), (0, '{"is_error":true}', "")]:
            with patch.object(app, "run", AsyncMock(return_value=failure)):
                asyncio.run(app.perform(chat, "send"))
                self.assertEqual(chat.draft, "retry me")
                self.assertEqual(chat.session, "old")
                self.assertFalse(chat.busy)
                self.assertTrue(chat.notice)

    def test_fake_claude_resumes_only_this_chat(self):
        async def scenario():
            chat = app.Chat(draft="--hello")
            for i in range(2):
                reply = json.dumps({"result": "Text\x1b[2J", "session_id": "abc"})
                with patch.object(app, "run", AsyncMock(return_value=(0, reply, ""))) as call:
                    await app.perform(chat, "send")
                    argv, stdin = call.await_args.args
                    self.assertNotIn(stdin, argv)
                    self.assertEqual(argv[argv.index("--tools")+1], "")
                    if i == 0:
                        self.assertNotIn("--resume", argv)
                    else:
                        self.assertEqual(argv[argv.index("--resume")+1], "abc")
                    self.assertNotIn("\x1b", chat.turns[-1][1])
                    chat.draft = "again"
        asyncio.run(scenario())


class TerminalTest(unittest.TestCase):
    def test_pty_tap_dictate_send_and_restore(self):
        with tempfile.TemporaryDirectory() as directory:
            rex = Path(directory, "rex")
            rex.write_text('#!/bin/sh\nprintf "%s" "$*" > "$LOG"\n')
            rex.chmod(0o700)
            log = Path(directory, "action")
            master, slave = pty.openpty()
            fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 36, 0, 0))
            original = termios.tcgetattr(slave)
            env = dict(os.environ, HOME=directory, LOG=str(log), REX_BLOCK="test",
                       PATH=directory + ":" + os.environ["PATH"])
            subprocess.run([ROOT / "install.sh"], cwd=directory, env=env, check=True, capture_output=True)
            proc = subprocess.Popen([Path(directory, ".local/bin/tiny-axe"), "--demo"],
                stdin=slave, stdout=slave, stderr=slave, env=env, cwd=directory)
            def wait_for(needle):
                end = time.monotonic()+3
                data = b""
                while needle not in data and time.monotonic() < end:
                    if select.select([master], [], [], 0.1)[0]:
                        data += os.read(master, 32768)
                self.assertIn(needle, data)
            try:
                wait_for(b"Touch test")
                os.write(master, b"\033[<0;8;23M\033[<0;8;23m")
                wait_for(b"Tap keyboard mic")
                self.assertEqual(log.read_text(), "do client.composer.open")
                os.write(master, b"\033[200~From my phone\033[201~\r")
                wait_for(b"From my phone")
                os.write(master, b"\033[<0;30;23M\033[<0;30;23m")
                wait_for(b"Received your draft")
                os.write(master, b"\x03")
                wait_for(app.LEAVE.encode())
                self.assertEqual(proc.wait(timeout=3), 0)
                self.assertEqual(termios.tcgetattr(slave), original)
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait()
                os.close(master)
                os.close(slave)


if __name__ == "__main__":
    unittest.main()

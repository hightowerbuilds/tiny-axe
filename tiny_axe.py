#!/usr/bin/env python3
"""A phone-sized Claude chat for Rex. Runs on the terminal host."""

from __future__ import annotations

import argparse
import asyncio
import codecs
from dataclasses import dataclass, field
import json
import os
import re
import shutil
import signal
import sys
import termios
import tty
import unicodedata
from urllib.parse import quote

ESC = "\033["
ENTER = ESC + "?1049h" + ESC + "?25l" + ESC + "?1002h" + ESC + "?1006h" + ESC + "?2004h"
LEAVE = ESC + "?2004l" + ESC + "?1006l" + ESC + "?1002l" + ESC + "0m" + ESC + "?25h" + ESC + "?1049l"
MOUSE = re.compile(r"\x1b\[<(\d+);(\d+);(\d+)([mM])")
CSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
KEYS = {
    "\x03": "quit", "\x11": "quit", "\x12": "rec", "\x13": "send",
    "\x15": "clear", "\x7f": "erase", "\x08": "erase",
    ESC + "A": "up", ESC + "B": "down", ESC + "5~": "up", ESC + "6~": "down",
    "\x1bOP": "rec", "\x1bOQ": "send", ESC + "11~": "rec", ESC + "12~": "send",
}


def clean(text):
    # Neither pasted text nor Claude's reply may control the terminal.
    text = text.replace("\r\n", "\n").replace("\r", "\n").expandtabs(2)
    return "".join(c for c in text if c == "\n" or c.isprintable())


class Input:
    """Keep partial UTF-8, mouse reports and bracketed pastes across reads."""
    def __init__(self):
        self.decoder = codecs.getincrementaldecoder("utf-8")("replace")
        self.pending = ""

    def read(self, data):
        if data in (b"\x03", b"\x11") and not self.pending.startswith(ESC + "200~"):
            yield ("quit",)
            return
        self.pending += self.decoder.decode(data)
        while self.pending:
            buf = self.pending
            if buf.startswith(ESC + "200~"):
                text, sep, tail = buf[6:].partition(ESC + "201~")
                if not sep:
                    return
                self.pending = tail
                yield ("text", clean(text))
                continue
            if buf.startswith("\033"):
                if len(buf) == 1 or buf == "\033O":
                    return
                if buf.startswith(ESC):
                    match = CSI.match(buf)
                    if not match and len(buf) < 64:
                        return
                    key = match[0] if match else buf[:2]
                else:
                    key = buf[:3] if buf[1] == "O" else buf[:2]
            else:
                key = buf[0]
            self.pending = buf[len(key):]
            if m := MOUSE.fullmatch(key):
                yield ("mouse", int(m[1]), int(m[2])-1, int(m[3])-1, m[4] == "m")
            elif key in KEYS:
                yield (KEYS[key],)
            elif len(key) == 1 and (key.isprintable() or key in "\r\n"):
                yield ("text", clean(key))


def cells(char):
    if unicodedata.combining(char) or char == "\ufe0f":
        return 0
    return 2 if unicodedata.east_asian_width(char) in "WF" else 1


def wrap(text, width):
    """Prefer word boundaries but still fit long URLs and wide characters."""
    for paragraph in text.split("\n"):
        line, size = "", 0
        for word in re.findall(r"\S+| +", paragraph):
            count = sum(map(cells, word))
            if size + count > width and size:
                yield line.rstrip()
                line, size = "", 0
                if word.isspace():
                    continue
            for char in word:
                if size + cells(char) > width:
                    yield line
                    line, size = "", 0
                line += char
                size += cells(char)
        yield line


@dataclass
class Chat:
    demo: bool = False
    shortcut: str = ""
    draft: str = ""
    turns: list = field(default_factory=list)
    session: str = ""
    notice: str = ""
    busy: str = ""
    scroll: int = 0
    max_scroll: int = 0
    new_reply: bool = False
    press: tuple | None = None
    targets: dict = field(default_factory=dict)
    gesture: str = "Tap REC to start"
    size: tuple = (0, 0)

    def hit(self, x, y):
        for name, (left, top, width, height) in self.targets.items():
            if left <= x < left + width and top <= y < top + height:
                return name

    def move(self, amount):
        self.scroll = min(self.max_scroll, max(0, self.scroll + amount))

    def mouse(self, button, x, y, released):
        if button in (64, 65):
            self.press = None
            self.move(-3 if button & 1 else 3)
            self.gesture = "Wheel down" if button & 1 else "Wheel up"
        elif button & 3 == 0:
            if button & 32 and not released:
                if self.press:
                    _, old_y, _ = self.press
                    self.move(y - old_y)
                    self.press = (x, y, None)  # a drag never activates a button
                    self.gesture = "Drag"
            elif released:
                press, self.press = self.press, None
                self.gesture = f"Tap {x+1},{y+1}"
                if press and press[2] and press[2] == self.hit(x, y):
                    return press[2]
            else:
                self.press = (x, y, self.hit(x, y))
                self.gesture = f"Press {x+1},{y+1}"

    def event(self, event):
        key = event[0]
        if key == "mouse":
            key = self.mouse(*event[1:])
        elif key:
            self.press = None
        if key in ("up", "down"):
            self.move(3 if key == "up" else -3)
        elif key in ("text", "erase", "clear") and self.busy != "send":
            if key == "text":
                self.draft += event[1]
            else:
                self.draft = "" if key == "clear" else self.draft[:-1]
            self.notice = ""
            self.scroll = 0
        elif key in ("rec", "edit", "send") and not self.busy:
            if key == "send" and not self.draft.strip():
                self.notice = "Add a message first"
            else:
                self.busy, self.notice = key, ""
                return key
        elif key == "quit":
            return "quit"


# The renderer also defines hit rectangles, in zero-based terminal cells.
BG, PANEL, WHITE, MUTED = "10131c", "1c2230", "f5f5ff", "a2aec4"
RED, MINT, INK, LILAC = "ff897d", "83e8c0", "121524", "b8a6ff"


def paint(text, fg, bg=BG, bold=False):
    def rgb(color):
        return ";".join(str(n) for n in bytes.fromhex(color))
    return f"{ESC}0;{1 if bold else 22};38;2;{rgb(fg)};48;2;{rgb(bg)}m{text}"


def render(chat, width, height):
    if chat.size != (width, height):
        chat.press = None
        chat.size = (width, height)
    chat.targets.clear()
    if width < 20 or height < 10:
        return ESC + "2J" + ESC + "H" + "Need 20x10"[:width]
    margin = max(0, (width - 76) // 2)
    width = min(width, 76)
    rows = [""] * height
    room = width - 4

    def line(y, text, fg=WHITE, bg=BG, bold=False, center=False):
        text = next(wrap(text, room))
        pad = width - sum(map(cells, text))
        left = pad // 2 if center else 2
        rows[y] = paint(" " * left + text + " " * (pad-left), fg, bg, bold)

    mode = "DEMO" if chat.demo else "CLAUDE"
    line(0, "TINY AXE" + mode.rjust(room-8), MINT, bold=True)
    buttons = 3 if height < 22 else 4
    button_y = height - buttons
    draft_h = min(6, max(2, height // 6))
    draft_y = button_y - draft_h - 1
    visible = draft_y - 2
    history = []
    reply_start = 0
    for question, answer in chat.turns:
        for label, text, color in (("YOU", question, MINT), ("CLAUDE", answer, LILAC)):
            if label == "CLAUDE":
                reply_start = len(history)
            history.append((label, color))
            history.extend((s, WHITE) for s in wrap(text, room))
            history.append(("", WHITE))
    draft = list(wrap(chat.draft + "▏", room)) if chat.draft else ["Your message..."]
    if len(draft) > draft_h:
        history.append(("DRAFT", MUTED))
        history.extend((s, WHITE) for s in draft[:-draft_h])
    chat.max_scroll = max(0, len(history) - visible)
    if chat.new_reply:
        chat.scroll = max(0, len(history) - reply_start - visible)
        chat.new_reply = False
    chat.move(0)
    end = len(history) - chat.scroll
    if history:
        for y, (text, color) in enumerate(history[max(0, end-visible):end], 1):
            line(y, text, color, bold=color != WHITE)
    elif visible >= 3:
        mid = 1 + visible // 2
        line(mid-1, "▂▃▅▃▆█▄▂▅▇▃▂", LILAC, center=True)
        line(mid, "Talk to Claude" if not chat.demo else "Touch test", bold=True, center=True)
        line(mid+1, "Dictate or type", MUTED, center=True)
    label = "DRAFT (cont.)" if len(draft) > draft_h else "DRAFT"
    status = chat.notice or (f"{chat.scroll} lines back" if chat.scroll else label)
    if chat.busy:
        status = "Asking Claude..." if chat.busy == "send" else "Opening Rex..."
    line(draft_y-1, status, RED if chat.notice else MUTED)
    draft = draft[-draft_h:]
    for i in range(draft_h):
        line(draft_y+i, draft[i] if i < len(draft) else "", WHITE if chat.draft else MUTED, PANEL)
    chat.targets["edit"] = (margin, draft_y, width, draft_h)
    hint = chat.gesture if chat.demo else "^R Rec   ^S Send"
    if chat.demo and chat.gesture == "Tap REC to start" and chat.draft.strip():
        hint = "Tap SEND to test"
    if chat.scroll and not chat.demo:
        hint = "Scroll down for latest"
    line(button_y-1, hint, MUTED, center=True)
    left = (width-1)//2
    right = width-left-1
    enabled = bool(chat.draft.strip()) and not chat.busy
    for i in range(buttons):
        a, b = ("● REC", "SEND ▸") if i == (buttons-1)//2 else ("", "")
        rows[button_y+i] = (paint(a.center(left), INK, RED, True) + paint(" ", BG)
                            + paint(b.center(right), INK if enabled else MUTED, MINT if enabled else PANEL, True))
    chat.targets["rec"] = (margin, button_y, left, buttons)
    chat.targets["send"] = (margin+left+1, button_y, right, buttons)
    return "".join(f"{ESC}{y+1};{margin+1}H" + paint("", WHITE) + ESC + "2K" + row
                   for y, row in enumerate(rows)) + ESC + "0m"


def rex_command(action, shortcut):
    if action == "rec" and shortcut:
        return ["rex", "open", "shortcuts://run-shortcut?name=" + quote(shortcut, safe="")]
    return ["rex", "do", "client.keyboard.show" if action == "edit" else "client.composer.open"]


async def run(args, text="", timeout=10):
    proc = await asyncio.create_subprocess_exec(
        *args, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE, start_new_session=True)
    try:
        out, err = await asyncio.wait_for(proc.communicate(text.encode()), timeout)
    finally:
        if proc.returncode is None:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            await proc.wait()
    return proc.returncode, out.decode(errors="replace"), err.decode(errors="replace")


async def perform(chat, action):
    try:
        if action != "send":
            if not shutil.which("rex") or not (os.getenv("REX_BLOCK") or os.getenv("REX_CLIENT")):
                chat.notice = "Use keyboard dictation"
                return
            code, _, _ = await run(rex_command(action, chat.shortcut))
            if code:
                chat.notice = "Open Rex keyboard manually"
            elif action == "rec" and chat.shortcut:
                chat.notice = "Paste dictated text"
            elif not chat.draft:
                chat.notice = "Tap keyboard mic"
            return
        question = chat.draft.strip()
        if chat.demo:
            answer = ("Received your draft. No message went to Claude.\n\n"
                      "Try a second message, then swipe through the conversation. "
                      "The line above REC and SEND shows the last touch event "
                      "that reached the terminal.")
        else:
            # Rex can start a shell before ~/.local/bin is on its PATH.
            claude = shutil.which("claude") or os.path.expanduser("~/.local/bin/claude")
            args = [claude, "-p", "--safe-mode", "--tools", "", "--strict-mcp-config",
                    "--disable-slash-commands", "--output-format", "json"]
            if chat.session:
                args.extend(["--resume", chat.session])
            code, out, err = await run(args, question, timeout=180)
            try:
                result = json.loads(out)
            except ValueError:
                result = {}
            if not isinstance(result, dict):
                result = {}
            answer = result.get("result")
            if code or result.get("is_error") or not isinstance(answer, str) or not answer.strip():
                chat.notice = clean(str(answer or err or "Claude error. Retry.")).strip()[:100]
                return
            if isinstance(result.get("session_id"), str):
                chat.session = result["session_id"] or chat.session
        chat.turns.append((question, clean(answer)))
        chat.new_reply = True
        chat.draft, chat.scroll = "", 0
    except FileNotFoundError:
        chat.notice = "Install Claude Code" if action == "send" else "Rex CLI missing"
    except asyncio.TimeoutError:
        chat.notice = "Timed out. Draft kept."
    except OSError:
        chat.notice = "Cannot start CLI"
    finally:
        chat.busy = ""


async def main(chat):
    loop = asyncio.get_running_loop()
    queue = asyncio.Queue()
    parser = Input()
    job = None
    fd = sys.stdin.fileno()
    saved = termios.tcgetattr(fd)
    try:
        tty.setraw(fd)
        sys.stdout.write(ENTER)
        loop.add_reader(fd, lambda: queue.put_nowait(os.read(fd, 4096)))
        loop.add_signal_handler(signal.SIGWINCH, queue.put_nowait, None)
        for sig in (signal.SIGHUP, signal.SIGTERM, signal.SIGINT):
            loop.add_signal_handler(sig, queue.put_nowait, b"")
        while True:
            sys.stdout.write(render(chat, *os.get_terminal_size(fd)))
            sys.stdout.flush()
            data = await queue.get()
            if data == b"":
                return
            if data is None:
                continue
            for event in parser.read(data):
                action = chat.event(event)
                if action == "quit":
                    return
                if action:
                    job = asyncio.create_task(perform(chat, action))
                    job.add_done_callback(lambda _: queue.put_nowait(None))
    finally:
        loop.remove_reader(fd)
        termios.tcsetattr(fd, termios.TCSADRAIN, saved)
        sys.stdout.write(LEAVE)
        sys.stdout.flush()
        if job and not job.done():
            job.cancel()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--demo", action="store_true", help="show touch events and simulate Claude")
    parser.add_argument("--shortcut", default="", metavar="NAME", help="open an iOS Shortcut for REC")
    args = parser.parse_args()
    if not (sys.stdin.isatty() and sys.stdout.isatty()):
        parser.error("open an interactive terminal")
    asyncio.run(main(Chat(args.demo, args.shortcut)))

# Tiny Axe for Rex

Talk to Claude from a phone-sized terminal. Tap **REC**, dictate into the
iPhone keyboard, review the draft, then tap **SEND**. Swipe vertically to
read earlier messages.

Tiny Axe runs on the computer hosting your [Rex session](https://www.superlogical.com/rex/docs/what-is-rex).
Rex on your iPhone handles the keyboard and touch input.

## Install on your Mac

Run this in Terminal on the Mac that hosts your Rex sessions.

```sh
curl -fsSL https://raw.githubusercontent.com/hightowerbuilds/tiny-axe/main/install.sh | sh
~/.local/bin/tiny-axe --demo
```

The [installer](install.sh) needs Python 3.9 or newer. If you need Python,
use [Homebrew](https://formulae.brew.sh/formula/python@3.14) with
`brew install python3` or the [macOS installer](https://www.python.org/downloads/macos/).
There are no pip dependencies. The demo works without Claude Code.

Re-run the install command to update. It replaces the Tiny Axe launcher at
`~/.local/bin/tiny-axe` and leaves your shell settings and existing chat
files alone. To launch by name, add the following line to `~/.zshrc` if
needed and open a new terminal.

```sh
export PATH="$HOME/.local/bin:$PATH"
```

To uninstall, remove `~/.local/bin/tiny-axe`. The installer also works on
Linux. From a checkout, run `./install.sh` to use your local copy.

## Try it without sending anything to Claude

Open the Mac's session in Rex on your iPhone and run

```sh
~/.local/bin/tiny-axe --demo
```

1. Tap **REC**. A tap that reaches Tiny Axe shows its coordinates just
   above the buttons. Rex can open the composer if the iPhone allows
   remote actions. Otherwise swipe up on Rex's key bar to open it manually.
2. Tap the keyboard microphone and speak. Stop dictation and review the
   text. Rex's own Send button puts the text in the Tiny Axe draft.
   You can also type or paste into the draft.
3. Tap the green **SEND** in Tiny Axe. The demo answers locally. Send a
   second message, then swipe up and down. Watch for `Drag` or `Wheel`.
   Dragging across a button cancels the press.
4. Press Ctrl+C to leave. A draft is discarded when you exit.

If a tap just opens the keyboard, try **Open Keyboard Manually** in
Rex's Keyboard settings. If the demo never reports taps or swipes, the
client may be handling them itself. You can put F1 and F2 on the Rex
key bar and enable **Haptic Feedback** there. Those keys work even
when touch events do not reach a terminal program.

## Chat with Claude

Install [Claude Code](https://code.claude.com/docs/en/setup) on the same Mac.
Run `claude` once to sign in, then exit Claude Code and start Tiny Axe.

```sh
claude auth status
~/.local/bin/tiny-axe
```

Only Tiny Axe's **SEND**, F2 or Ctrl+S submits the draft to Claude. Return
inserts a line break. Each launch starts a new conversation. Follow-ups
resume the session ID Claude returned. Claude Code can save its own
session history on the host. Tiny Axe keeps the draft in memory and runs
Claude in safe mode with tools disabled. Failed sends keep your draft.
Check before retrying if a request timed out.

| Action | Terminal input |
| --- | --- |
| Open dictation composer | REC, Ctrl+R or F1 |
| Open keyboard | Tap draft |
| Submit draft | SEND, Ctrl+S or F2 |
| Read conversation | Vertical drag, wheel, up/down arrows or Page Up/Down |
| Edit or clear draft | Backspace or Ctrl+U |
| Exit | Ctrl+C |

## Select your phone

REC uses [Rex's composer action](https://www.superlogical.com/rex/docs/reference/ios-actions).
For automatic opening, check **Settings → General → Remote Control** on
the iPhone. Only allow it for a host you trust. To target the correct app
when several clients are attached, use [Rex's client list](https://www.superlogical.com/rex/docs/reference/cli)
and replace `PHONE_ID` with your phone's ID or label.

```sh
rex client ls
REX_CLIENT=PHONE_ID ~/.local/bin/tiny-axe --demo
```

Check the [Rex iOS settings](https://www.superlogical.com/rex/docs/reference/ios-settings)
and [Apple's Dictation instructions](https://support.apple.com/guide/iphone/dictate-text-iph2c0651d2/ios)
if the microphone is missing. The default REC action opens a text composer.
iOS decides when to start listening. Tiny Axe receives text and has no
access to the phone's raw microphone audio.

## Experiment with a vibrating REC button

Rex documents haptics for its own key bar. Its iOS action list does not
document an action to fire a vibration from an arbitrary terminal button.
An optional [Apple Shortcut](https://support.apple.com/guide/shortcuts/apd624386f42/ios)
can provide the vibration and start dictation. This route still needs
verification on an iPhone, including whether Rex will open a Shortcuts URL.

Create a shortcut named **Tiny Axe Rec** with these actions in order.

1. **Vibrate Device**
2. **Dictate Text**
3. **Copy to Clipboard** using the dictated text
4. **Open App** and choose **Rex**

Run the shortcut once on the phone to handle any permission prompts.
Then in the target pane run

```sh
REX_CLIENT=PHONE_ID ~/.local/bin/tiny-axe --demo --shortcut "Tiny Axe Rec"
```

Tap REC and speak. When Rex returns, paste the clipboard into the draft,
review it and tap SEND. This replaces your clipboard contents. If Rex
declines the URL, you can run the shortcut directly on the phone. Remove
`--demo` to use Claude.

## Development

`./tiny-axe --demo` runs the checkout directly. `python3 -m unittest -v`
tests installation and upgrades in temporary home directories, then runs
the installed app in a 36-column pseudo-terminal with simulated touches,
a fake Rex executable and a simulated Claude conversation.

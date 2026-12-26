# Tiny Axe

<img src="assets/icon.png" width="104" alt="Tiny Axe drawn in characters, with a green head and an orange handle" />

Tiny Axe is an Expo SDK 58 and React Native iPhone app for running coding
agents from your phone. It works like a small terminal multiplexer: a dark
#242424 screen set in JetBrains Mono, a status line for the computer in use,
and an inbox of sessions grouped by what they need. **needs you** (an agent
failed), **done** (finished, not yet read), **working** and **idle**. Every
session runs on one of your own computers (macOS or Linux) through the Tiny
Axe bridge, and keeps working after you leave it. Type a message, or dictate
it with the iPhone keyboard's mic, then send it. Settings lists the computers this phone is signed in to and
which agents are signed in on each.

On an iPad the lists and the open chat sit side by side, in either direction. The same build
runs on both; register each device once with `npx eas-cli@latest device:create`.

**Dog ears.** Tap the small axe beside any part of a reply to save it, and tap it again to take
it back. The **dog ears** tab lists what you saved on that computer: put
the pieces in order, copy one or all of them as an outline, or open the chat at
that piece. The axe beside a chat's message box counts its dog ears and opens just those. Code and text meant for copying have a **copy** button, and links open in Chrome
(or your default browser if Chrome isn't installed).

**Code explanations.** In a project session, ask an agent to explain a few lines of code.
Its reply can include a highlighted excerpt with a note underneath. A file and line number
show where the bridge matched the code when the reply finished. If it can’t find a unique
match, the excerpt is labelled unverified. Tap **ask about these lines** to quote the code
in a follow-up, or tap the axe to save the excerpt and note together.

## Develop with hot reload

`npm run dev` starts Metro for Expo Go. Every save reloads the app on the
phone in about a second, and it costs no EAS builds. Open Expo Go signed in to
the same Expo account and pick the Tiny Axe server under **Development
servers**, or scan the QR code. Use `npm run dev:tunnel` when the phone isn't on
the Mac's Wi-Fi. Expo Go shows the Expo Go icon. Everything else, including
pairing and keyboard dictation, matches the installed app.

## Preview from an iPhone

Install Node 22.18+ and run these commands in the checkout on your Mac.

```sh
npm ci
npx expo login
npm start
```

Install [Expo Go](https://apps.apple.com/us/app/expo-go/id982107779) on the iPhone.
Use the [same Expo account](https://docs.expo.dev/troubleshooting/expo-go-sign-in-required/)
on both devices. On the same Wi-Fi, scan the Expo QR code with the iPhone camera.

**Working remotely in Rex** — Run the following on your Mac instead of
`npm start` to create a temporary Expo preview tunnel.

```sh
npm start -- --tunnel
```

Open the HTTPS link ending in `/_expo/loading?platform=ios` in Safari. If the
CLI prints `/_expo/loading`, append `?platform=ios`. Choose **Expo Go**.
Leave the process running. Ctrl+C stops it. Treat the tunnel URL as public
and keep secrets out of the app and development server. The tunnel serves
the app only. It does not forward the Claude bridge.

## Controls

| Action | How to use it |
| --- | --- |
| Message | Tap the box at the bottom. It opens over the conversation so you can see what you type; **done** hides the keyboard. To talk instead, tap the mic on the iPhone keyboard; Apple dictation fills in the text, and you can fix it before sending. |
| Send | Tap **send**. An empty message can't be sent. Replies show as formatted Markdown. |
| Queue | Keep sending while the agent works: up to 10 messages wait under **up next** and go one at a time, in order, even with the app closed. **edit** takes one back into the box and **✕** drops it. If the agent fails, you stop it or the computer restarts, the rest are held until you tap **send them**. When three agents are already working, a message in another session waits for the first one free. |
| Scroll | Swipe through the conversation. |
| Sessions | Tap **+ new**, choose an agent, then type or dictate. Tap **‹ sessions** to return while the agent works. The list groups sessions by state and checks back while any agent is working. Opening a done session marks it idle. Pull down to refresh. |
| Stop | Tap **■ stop** in a working session to end that agent's run. Up to three agents work at once. |
| Rename | Double-tap a session's name at the top of the session, type the new one, then tap **done** on the keyboard. |
| History | Press and hold a session in the list (or tap **→ history** inside it) to move it to **history**. Each session there shows when it started and ended. Open one to read it, and tap **reopen** to keep going: the agent picks up the same conversation. Past 50 open sessions, the one idle longest moves to history on its own. History keeps 200. |
| Settings | Sign in to your computers and switch between them, check which agents are signed in there, copy the command to sign in to one, and turn haptics on or off. |

Pairing reads the clipboard only when you tap **paste code**. Dictation is the
keyboard's own, so Tiny Axe never asks for the microphone, and the bridge
only receives the text you send.

## Sign in to a computer

Tiny Axe relays every session through a computer you own, running macOS or
Linux. The agents run there with that computer's own sign-ins, so your
Claude, Codex and Gemini subscriptions stay with their official apps.

On each computer, Mac or Linux, run this once. Run it again to update.

```sh
curl -fsSL https://raw.githubusercontent.com/hightowerbuilds/tiny-axe/main/install.sh | sh
tiny-axe-tui
```

It installs for you alone, without `sudo`, in `~/.local/share/tiny-axe`. On Linux it brings its own
Erlang, Elixir and Node where the computer has none that are recent enough; on a Mac, run
`brew install elixir node` first. Then install and sign in to the agents you use from the **agents**
screen: [Claude Code](https://code.claude.com/docs/en/setup),
[Codex](https://github.com/openai/codex) or
[Antigravity CLI](https://antigravity.google/docs/install) (`agy`, Google's replacement for Gemini
CLI).

**On Omarchy and other Arch systems**, run `sudo pacman -S openssl-3` first if the installer asks for
it. Omarchy's firewall is on, so also run `sudo ufw allow 8787/tcp`, or the phone can't
reach the computer at home. Checked on Arch, Ubuntu 22.04 and 24.04, Debian 12 and Fedora.

To work on Tiny Axe itself, clone it, then run `npm ci` and `npm run tui`.

The bridge is written in Elixir (`bridge_ex/`), so a crash in one session
restarts just that session. [docs/bridge.md](docs/bridge.md) explains how it is
built and what comes next. The first run downloads its libraries and
compiles it. The older Node bridge still runs with `npm run bridge:node`
while the Elixir one settles in; both use the same key, so phones stay signed
in either way.

This opens **Tiny Axe in the terminal**. Run `npm run tui:install` once to get it as
`tiny-axe-tui`, a command that works in any folder. The folder you run it in becomes the first
choice for new sessions on the phone, where you can always pick another. It starts the bridge in the
background, or connects to the one already running, and has four screens:

| Screen | What it's for |
| --- | --- |
| **activity** | Watch the open sessions: what each agent is doing, its reply as it is written, what is waiting for your OK on the phone, and the latest approvals. |
| **phone** | The QR code to sign a phone in, `c` to copy the code, `n` for a new code that signs every phone out, and the phones that have connected. |
| **agents** | Which agents are installed and signed in. Enter runs the agent's own sign-in or installer, then comes back. |
| **folders** | Where agents may work. Add or remove a folder, switch between full access and asking first, and press `s` to choose where new sessions start. |

Everything works with the mouse: click tabs, sessions, folders, agents and the buttons along the
bottom, and use the wheel to move through lists, a long reply and the approvals. The keys do the
same: the arrow keys, Tab or 1 to 4 to move, Page Up and Page Down for the reply, `r` to restart the
bridge, `x` to stop it and `q` to quit. `m` turns the mouse off, so you can select text in the window,
and on again.

One window oversees the whole computer: every session in every folder. Run `tiny-axe-tui` again
somewhere else and it doesn't open a second one; it hands that folder to the open window and says
which window that is. `tiny-axe-tui --here` moves it to the window you are in.

Quitting leaves the bridge running, so phones stay connected. After the computer restarts, open
Tiny Axe once to start it again, or press `l` once to have it start by itself: when you log in to a
Mac, or when a Linux computer starts, where it also comes back after a crash.
If your network gives the computer a new address, the bridge moves to it and the phone finds it by the
computer's name (such as `studio.local`), with no new code to scan. That needs both on the same network.
Prompting happens only on the phone.

On the first run, open the phone app and tap **scan code** (or press `c` and tap **paste code**). That signs
the phone in to this computer for good: the bridge saves its key in
`~/.tiny-axe/bridge-key`, readable only by your user, and later runs reuse it,
so the phone reconnects on its own.

The same can be done with commands, for scripts or a computer without a screen:

| Command | What it does |
| --- | --- |
| `npm run bridge` | Starts the bridge. Phones that signed in before reconnect. |
| `npm run bridge -- --show-code` | Prints the code again, to sign in another phone or after the computer's address changed. |
| `npm run bridge -- --new-code` | Makes a new key, which signs out every phone. |
| `npm run bridge -- --allow ~/code/project` | Lets phones start sessions in that project folder. |
| `npm run bridge -- --trust ~/code/project` | The same, but agents there edit files and run commands without asking. Each one is still logged. `--allow` makes them ask again. |
| `npm run bridge -- --remove ~/code/project` | Takes a folder off the list. `--folders` shows the list. |

**Several computers.** Sign in to each one the same way. Settings lists them
under **computers**; tap **use** to switch, or tap the status line at the top.
Each computer keeps its own sessions. **✕** removes a computer from the phone.

**Network.** The phone and the computer need the same Wi-Fi or a private VPN,
and iOS asks once for local network access. On Linux, allow port 8787 through
the firewall if one is on (for example `sudo ufw allow 8787/tcp`). With a
VPN such as [Tailscale](https://tailscale.com/kb/1015/100.x-addresses), set
`TINY_AXE_HOST` to the computer's VPN address before starting the bridge.
`TINY_AXE_PORT` changes the port and `TINY_AXE_NAME` the name the phone shows.
Keep the bridge itself off the public internet. To use it away from home, a small relay in
`relay/` passes the sealed messages between the phone and the computer without being able to
read them; see [docs/bridge.md](docs/bridge.md#away-from-home). The relay only lets in computers on its
list: a new one shows a `relay/allow …` command on its phone screen to run on the computer that set
the relay up.
The computer has to be awake: on a Mac, press `k` on the phone screen of `tiny-axe-tui` to keep it
awake while it is plugged in.

**Security, kept simple.** The code is the password: anyone with it and
network access can use your agents through that computer, so keep it private.
Requests and replies travel in TweetNaCl secret boxes over local HTTP, with
timestamps and nonces against replays. An address that sends too much, or
fails too often (for example by guessing at the code), is turned away for a
minute. The phone stores codes in the iPhone Keychain. Addresses, timing and
message lengths remain visible on the network.

**Project folders.** **+ new** asks which agent, then where it should work: a folder you used
before, **choose a folder** to find any other in your home folder on that computer, or **just
chat**, with no folder and no tools. Hidden folders and `~/Library` can't be opened. Two choices
sit above the list:

- **full access** (the usual one): the agent edits files, runs any command, installs packages and
  uses the network without asking, for up to two hours a message. It can do whatever you can do
  in a terminal on that computer, outside the folder too. Turning it on for a folder asks for
  Face ID (or your passcode).
- **ask first**: the agent reads on its own, and every edit and command waits for **allow** or
  **deny** on the phone. The session shows under **needs you** until you answer. **allow** asks
  for Face ID; **deny** doesn't.

The choice belongs to the folder, so it covers every session there. While an agent works, the
session lists what it is doing. Approvals and what agents do with full access are logged in the
bridge's database. Your own MCP servers and connectors (mail, banking and so on) stay off for
Claude Code and Codex. Claude Code in a folder needs Node.js on the computer. On the
computer, `npm run bridge -- --allow`, `--trust`, `--remove` and `--folders` manage the same list.

For plain chat, sending passes the reviewed text to the computer. The bridge runs the agent in
`~/.tiny-axe/scratch`: Claude Code with tools and customizations disabled,
Codex in its read-only sandbox, and Antigravity headless in its sandbox, as a
background job: the phone gets an answer right away and checks on the job
every second while you watch, showing the reply as it is written (Codex shows it a message at a time). It accepts follow-ups only for
conversations it created. Sessions are saved in `~/.tiny-axe/bridge.db`
(readable only by your user), so they come back after the bridge or the
computer restarts, and Claude Code keeps its own history. A session that was
working when the bridge stopped says so and asks you to send again. When a
run fails, the session moves to **needs you** and the prompt returns to the
draft.

## Install the standalone iPhone app

The native build includes the custom icon. Tiny Axe records no audio itself:
dictation is the iPhone keyboard's, and only the text you send goes to your
computer.

For local development with a connected device, Xcode, CocoaPods and signing
configured, run `npm run ios`. The bundle identifier is
`com.hightowerbuilds.tinyaxe`. For a remotely installable build, use the
[Expo internal distribution](https://docs.expo.dev/build/internal-distribution/)
profile in `eas.json` with your Apple Developer membership. This checkout is
linked to the [Tiny Axe Expo project](https://expo.dev/accounts/lukehightower/projects/tiny-axe).
Run `npx eas-cli@latest device:create` only when adding an unregistered phone.

```sh
npm run ios:preview
```

The first build of a new app asks you to sign in to Apple so EAS can create
its certificate and provisioning profile. Include your iPhone in the profile.
Later builds reuse the stored credentials. EAS builds only committed code, so
commit before building. Open the completed build from the
[Expo builds page](https://expo.dev/accounts/lukehightower/projects/tiny-axe/builds)
in Safari on that iPhone and tap **Install**. This profile bundles the JavaScript and runs
without a Metro server. Live conversations still need the bridge on one of your computers.

**Updating the installed app without a build.** Builds from version 1.1.0 on
include `expo-updates`. After committing a change that touches only JavaScript,
TypeScript or bundled images, run `npm run ios:update`. The phone downloads the
update the next time the app opens and uses it the time after that, so close
and reopen the app twice. A new build (`npm run ios:preview`) is needed only
when something native changes: a dependency with native code, `app.json`,
permissions or the icon. When that happens, raise `version` in `app.json`
first. Updates are matched to builds by that version, and an update must never
reach a build with different native code.

## Verify changes

```sh
npm run typecheck
npm test
npm run test:bridge
npm run test:ui
npm run bundle:ios
```

The Node tests use local loopback and mock replies. `npm run test:bridge` runs
the Elixir bridge's tests and the terminal app's, including TweetNaCl compatibility, restarts and
crashed sessions. The touchscreen tests
start the Elixir bridge with fake agents (`TINY_AXE_BRIDGE=node` uses the
older Node bridge instead), pair the page with it and use Chrome
locally and Playwright Chromium in CI. Pairing, keyboard dictation and haptics
require an iPhone for end-to-end testing. The iOS export checks the JavaScript and assets.
It does not create a signed IPA.

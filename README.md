# Tiny Axe

<img src="assets/icon.png" width="104" alt="Tiny Axe with an orange blade and green handle on brushed silver" />

Tiny Axe is an Expo SDK 58 and React Native iPhone app for running coding
agents from your phone. It works like a small terminal multiplexer: a dark
#242424 screen set in JetBrains Mono, a status line for the computer in use,
and an inbox of sessions grouped by what they need. **needs you** (an agent
failed), **done** (finished, not yet read), **working** and **idle**. Every
session runs on one of your own computers (macOS or Linux) through the Tiny
Axe bridge, and keeps working after you leave it. Dictate a draft, review it,
then send it. Settings lists the computers this phone is signed in to and
which agents are signed in on each.

## Develop with hot reload

`npm run dev` starts Metro for Expo Go. Every save reloads the app on the
phone in about a second, and it costs no EAS builds. Open Expo Go signed in to
the same Expo account and pick the Tiny Axe server under **Development
servers**, or scan the QR code. Use `npm run dev:tunnel` when the phone isn't on
the Mac's Wi-Fi. Expo Go uses the Whisper recognizer instead of Apple speech
recognition and shows the Expo Go icon. Everything else, including pairing,
matches the installed app.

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
| Talk | Tap the orange mic, allow microphone access and speak. Tap Stop to review the draft. Tap Talk again to add more. |
| Undo | Remove the last take. Tap the × beside the draft to clear all takes. |
| Send | Tap Send after reviewing the draft. An empty message cannot be sent. |
| Joystick | Drag the orange knob left to select Undo or right to select Send. Release and tap the center to confirm. Return to center before releasing to cancel. |
| Scroll | Flick the knob vertically or swipe through the conversation. |
| Sessions | Tap **+ new**, choose an agent, then talk. Tap **‹ sessions** to return while the agent works. The list groups sessions by state and checks back while any agent is working. Opening a done session marks it idle. Pull down to refresh. |
| Stop | Tap **■ stop** in a working session to end that agent's run. Up to three agents work at once. |
| Settings | Pair a builder, check which agents are signed in there, copy the command to sign in to one, and turn haptics on or off. |

Tiny Axe has no keyboard or editable text fields. Pairing reads the clipboard
only when you tap **paste code**.

Expo Go uses [Expo Audio](https://docs.expo.dev/versions/v58.0.0/sdk/audio/) to
record up to 30 seconds per take. A local [Whisper](https://github.com/openai/whisper)
recognizer turns the recording into English text after you stop. The first
take loads about 37 MB of model and runtime files from the preview server.
Your phone processes the audio and removes the temporary recording after
reading it. The computer's bridge only receives text you choose to send.

`npm start` and `npm run web` prepare the preview files automatically.
If you launch Metro directly, run `npm run prepare:voice` first. This downloads
the [quantized Tiny English model](https://huggingface.co/ggerganov/whisper.cpp)
and verifies its checksum. Keep the preview server running while using Expo Go.

The iPhone can suppress [haptics](https://docs.expo.dev/versions/latest/sdk/haptics/)
during dictation, camera use or Low Power Mode. The physical device is the
place to verify the feel of the joystick.

## Sign in to a computer

Tiny Axe relays every session through a computer you own, running macOS or
Linux. The agents run there with that computer's own sign-ins, so your
Claude, Codex and Gemini subscriptions stay with their official apps.

On each computer, install Node 22.18+ and
[Claude Code](https://code.claude.com/docs/en/setup), clone Tiny Axe, then:

```sh
npm ci
claude auth status
npm run bridge
```

The first run prints a QR code and a line starting with `tinyaxe:1:`. On the
phone, tap **scan code** (or copy the line and tap **paste code**). That signs
the phone in to this computer for good: the bridge saves its key in
`~/.tiny-axe/bridge-key`, readable only by your user, and later runs reuse it,
so the phone reconnects on its own.

| Command | What it does |
| --- | --- |
| `npm run bridge` | Starts the bridge. Phones that signed in before reconnect. |
| `npm run bridge -- --show-code` | Prints the code again, to sign in another phone or after the computer's address changed. |
| `npm run bridge -- --new-code` | Makes a new key, which signs out every phone. |

**Several computers.** Sign in to each one the same way. Settings lists them
under **computers**; tap **use** to switch, or tap the status line at the top.
Each computer keeps its own sessions. **✕** removes a computer from the phone.

**Network.** The phone and the computer need the same Wi-Fi or a private VPN,
and iOS asks once for local network access. On Linux, allow port 8787 through
the firewall if one is on (for example `sudo ufw allow 8787/tcp`). With a
VPN such as [Tailscale](https://tailscale.com/kb/1015/100.x-addresses), set
`TINY_AXE_HOST` to the computer's VPN address before starting the bridge.
`TINY_AXE_PORT` changes the port and `TINY_AXE_NAME` the name the phone shows.
Keep the bridge off the public internet.

**Security, kept simple.** The code is the password: anyone with it and
network access can use your agents through that computer, so keep it private.
Requests and replies travel in TweetNaCl secret boxes over local HTTP, with
timestamps and nonces against replays. The phone stores codes in the iPhone
Keychain. Addresses, timing and message lengths remain visible on the network.

Sending passes the reviewed text to the computer. The bridge runs Claude Code
with tools and customizations disabled, in a temporary directory, as a
background job: the phone gets an answer right away and checks on the job
every two seconds while you watch. It accepts follow-ups only for
conversations it created. Sessions live in the bridge's memory until it
stops, and Claude Code can store its own history. When a run fails, the
session moves to **needs you** and the prompt returns to the draft.

## Install the standalone iPhone app

The native build includes the custom icon and [speech recognition](https://github.com/jamsch/expo-speech-recognition).
Apple speech recognition may process audio remotely depending on iPhone
configuration. Tiny Axe does not send recordings to your computer. Only reviewed
text goes to Claude when you send.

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
npm run test:ui
npm run bundle:ios
```

The Node tests use local loopback and mock replies. The touchscreen tests
start a real bridge with fake agents, pair the page with it and use Chrome locally and Playwright Chromium in CI with a simulated microphone.
To include a real transcription test, set `TINY_AXE_TEST_WAV` to the absolute
path of [the whisper.cpp JFK speech sample](https://github.com/ggml-org/whisper.cpp/blob/master/samples/jfk.wav)
before running `npm run test:ui`. Pairing, microphone access and haptics
require an iPhone for end-to-end testing. The iOS export checks the JavaScript and assets.
It does not create a signed IPA.

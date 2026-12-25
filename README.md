# Tiny Axe

<img src="assets/icon.png" width="104" alt="Tiny Axe with an orange blade and green handle on brushed silver" />

Tiny Axe is an Expo SDK 58 and React Native iPhone app for running coding
agents from your phone. It works like a small terminal multiplexer: a dark
#242424 screen set in JetBrains Mono, a status line for the paired builder,
and an inbox of sessions grouped by what they need. **needs you** (an agent
failed), **done** (finished, not yet read), **working** and **idle**. Agents
keep working on the builder after you leave a session. Dictate a draft,
review it, then send it. The Settings tab pairs a builder and shows which
agents are signed in there. Until you pair a builder, the app shows how to
pair one.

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
reading it. The Mac bridge only receives text you choose to send.

`npm start` and `npm run web` prepare the preview files automatically.
If you launch Metro directly, run `npm run prepare:voice` first. This downloads
the [quantized Tiny English model](https://huggingface.co/ggerganov/whisper.cpp)
and verifies its checksum. Keep the preview server running while using Expo Go.

The iPhone can suppress [haptics](https://docs.expo.dev/versions/latest/sdk/haptics/)
during dictation, camera use or Low Power Mode. The physical device is the
place to verify the feel of the joystick.

## Pair with Claude Code

On the Mac, install and sign in to [Claude Code](https://code.claude.com/docs/en/setup).
Keep a second Mac terminal open for the bridge.

```sh
claude auth status
npm run bridge
```

1. Put the iPhone and the Mac on the same private Wi-Fi. Allow local network
   access for the app when iOS asks.
2. On the Sessions tab, tap **scan code** and scan the bridge QR. To do
   everything on one phone, copy the entire line starting with `tinyaxe:1:`
   from Rex and tap **paste code**. Keep this code private.
3. The status line shows the builder's name and **● online** after a
   successful connection. Test, pair again or disconnect in Settings.
   Changing builders clears the session list on the phone.

For remote chat you need a private route between the phone app and the Mac.
A remote terminal session alone does not provide that route. For example, with
a device-wide VPN on both devices, set `TINY_AXE_HOST` to the Mac's VPN IPv4
address before starting the bridge. The bridge supports LAN addresses and
[the shared IPv4 range used by Tailscale](https://tailscale.com/kb/1015/100.x-addresses)
when explicitly selected. It binds one address on port 8787. Override the
port with `TINY_AXE_PORT`. Keep this listener off the public internet.

The QR contains a fresh secret for this bridge process. Anyone with the code
and network access can use your Claude account through the bridge. Ctrl+C
stops it. A restart generates a new code and requires pairing again. iOS
stores the pairing in Keychain through Expo SecureStore. Disconnect to remove
it from the phone. Request and reply bodies travel in TweetNaCl secret boxes
over local HTTP. Addresses, timing and message lengths remain visible.

Sending passes the reviewed text to the Mac. The bridge runs Claude Code
with tools and customizations disabled, in a temporary directory, as a
background job: the phone gets an answer right away and checks on the job
every two seconds while you watch. It accepts follow-ups only for
conversations it created. Sessions live in the bridge's memory until it
stops, and Claude Code can store its own history. When a run fails, the
session moves to **needs you** and the prompt returns to the draft.

## Install the standalone iPhone app

The native build includes the custom icon and [speech recognition](https://github.com/jamsch/expo-speech-recognition).
Apple speech recognition may process audio remotely depending on iPhone
configuration. Tiny Axe does not send recordings to the Mac. Only reviewed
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
without a Metro server. Live conversations still need the Mac bridge.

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

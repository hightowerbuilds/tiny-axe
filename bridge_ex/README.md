# Tiny Axe bridge (Elixir)

The program on your computer that the Tiny Axe phone app talks to. Start it from the
repository root with `npm run bridge` (see the main README), or from here:

```sh
mix deps.get
elixir --erl +Bd -S mix tiny_axe.bridge            # --show-code, --new-code
mix test
```

It speaks the same encrypted protocol as `src/protocol.ts` and the Node bridge in `bridge/`,
and uses the same key file, so phones don't need to sign in again.

| Module | Job |
| --- | --- |
| `TinyAxe.TUI`, `TUI.Model`, `TUI.View`, `TUI.Text` | The terminal app, started by `bin/tiny-axe-tui`. |
| `TinyAxe.Daemon`, `TinyAxe.Client` | The bridge in the background, and talking to it from this computer. |
| `TinyAxe.CLI` | Picks the private address, prints the pairing code and starts a bridge. |
| `TinyAxe.Bridge` | One bridge's supervisor. Children restart `:rest_for_one`. |
| `TinyAxe.Router` | `POST /v1/chat`: opens the request, checks replays, dispatches, seals the reply. |
| `TinyAxe.Sessions` | Starts session processes and enforces 3 running agents and 50 sessions. |
| `TinyAxe.Session` | One process per session. Runs its agent in a supervised task and saves every change. |
| `TinyAxe.Store` | SQLite at `~/.tiny-axe/bridge.db`, so sessions survive restarts. |
| `TinyAxe.Agents.Claude` | The official `claude` CLI, restricted as in the Node bridge. |
| `TinyAxe.Agents.Fake` | Stand-in agent for the phone tests (`TINY_AXE_FAKE=1`). |
| `TinyAxe.Providers` | Which agent CLIs are installed and signed in. |
| `TinyAxe.Secretbox`, `TinyAxe.Protocol` | XSalsa20-Poly1305 as in TweetNaCl, and the wire format. |
| `TinyAxe.Replay`, `TinyAxe.Identity` | The 90-second replay guard, and the key in `~/.tiny-axe/bridge-key`. |

Agent CLIs run with the prompt on stdin, in `~/.tiny-axe/scratch` (a fixed folder, so Claude's
`--resume` still works after a restart). They are started through `/bin/sh`, so the bridge
runs on macOS and Linux; Windows needs a different launcher.

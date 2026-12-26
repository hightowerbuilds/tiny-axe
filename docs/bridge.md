# The Tiny Axe bridge

The bridge is the program on each of your computers that the phone talks to. It runs the
official agent CLIs there, signed in to your own plans, and keeps your sessions. This document
covers how it is built today and the plan for what comes next: more agents, agent access with
approvals, reaching a computer away from home, and Anchors.

Written December 25, 2026, after the Elixir bridge (commit `4cc3dc8`) and streaming replies
(`0d03d1e`) shipped.

## Principles

1. **Your plans stay with their official apps.** The bridge starts the unmodified `claude`,
   `codex` and `agy` programs and talks to them only through their documented command-line
   interfaces. It never reads, stores or forwards their sign-in tokens.
2. **One person per bridge.** A bridge serves the phones of the person whose computer it is.
   Nothing about it pools or shares a plan between people.
3. **Simple security.** The pairing code is the password. Every request is sealed with it, is
   only good for 90 seconds, and works once. No accounts and no servers of ours in the middle.
4. **A crash costs one session at most.** Every session is its own supervised process and
   every change is on disk before the phone hears about it.

## What runs on the computer

```
TinyAxe.Bridge  (Supervisor, :rest_for_one)
├── Store             one SQLite connection: ~/.tiny-axe/bridge.db
├── Registry          thread id → session process, plus each session's list summary
├── Task.Supervisor   agent runs, one task per working session
├── DynamicSupervisor session processes (TinyAxe.Session, :transient)
├── Replay            nonces seen in the last 90 seconds
├── Providers         which agent CLIs are installed and signed in (15 s cache)
├── Sessions          admission: 3 running agents, 50 open sessions, 200 in History
└── Bandit (:http)    POST /v1/chat → TinyAxe.Router
```

- **Order matters.** Children start top to bottom, and `:rest_for_one` restarts everything
  below a child that dies. If the store goes down, the sessions and the listener restart after
  it, so nothing writes to a missing database. If one session dies, the DynamicSupervisor
  restarts only that session, from disk.
- **A session process** owns its state and its running agent. It writes every change through
  the store before replying, publishes its summary in the Registry (so listing sessions never
  waits on a busy one), and traps exits so a stop or a crash also ends the agent's OS process.
- **An agent run** is a task under `Task.Supervisor`. The CLI runs under an Erlang Port,
  started through `/bin/sh` so the prompt arrives on stdin from a private temporary file
  (`0600`) and never on the command line. stderr is discarded so CLI internals never reach the
  phone. The task watches its session; if the session goes away, the CLI is killed.
- **The working folder** is `~/.tiny-axe/scratch` for plain chat, fixed so a CLI's own session
  can be resumed after a restart. A session started in a project folder (agent access, below)
  runs there instead, and keeps that folder for every later message.
- **Restarts.** At boot the bridge starts a process for every saved session. A session that was
  working when the bridge stopped comes back as **needs you** with "The bridge stopped while
  this agent was working. Send your message again."
- **A finished turn** is saved in one transaction with the CLI's session id and the session's new
  state, and only then shown as done. If that fails, nothing of it is kept, and the session says the
  agent finished but its answer couldn't be saved, so you check its work before sending again.
- **The queue.** Messages sent while an agent works wait in their session, saved with it. When any
  agent ends, `Sessions` starts the next waiting message there is room for, longest-waiting session
  first, so the three-agent limit still holds. A failure, a stop, a restart or a move to History
  *holds* a queue: what is left was written expecting the message before it to work out, so nothing
  more runs until you say so. A message goes to the CLI only once the turn before it has ended.
- **Limits.** Starting, archiving and reopening a session all go through `Sessions`. Past 50 open, the
  ones idle the longest move to History (never one that is working, has a message about to be sent or was just reopened); past 200
  there, the ones moved longest ago are deleted.

### Storage

`~/.tiny-axe/bridge.db`, readable only by you, in WAL mode.

| Table | Holds |
| --- | --- |
| `sessions` | id (the phone's handle), provider, the CLI's own session id, title, updated, state, pending prompt, error, `unsent` (a message the agent failed on or was cut off from, until the next one is sent), `queue` (messages waiting their turn, as JSON) |
| `turns` | session, n, prompt, answer (the last 200 per session) |
| `dogears` | saved pieces and headings: kind, text, session, title, provider, created, position |

Partial replies are kept in memory only; the saved turn is the finished answer. Planned
additions: `events` (protocol v2, below), `folders` (agent access) and `audit` (approved tool
calls, for the security pass).

## The terminal app

`bin/tiny-axe-tui` (`npm run tui`) sets the bridge up and shows what it is doing. It never prompts an
agent. It is a separate program from the bridge and talks to it as a phone does, with the key
saved on this computer (`TinyAxe.Client`), so it works the same whether it started the bridge or
found one running.

- **`TinyAxe.Daemon`** starts the bridge with `nohup`, so it outlives the app and its terminal.
  A running bridge writes its process id and address to `~/.tiny-axe/bridge.json`; its output
  goes to `bridge.log`, which never holds the code. Starting one ends any that no longer answers,
  after giving it time to move.
- **`TinyAxe.Network`** follows this computer's address. When it changes, only the listener moves,
  so agents keep working. `ping` and `sessions` tell phones the computer's `.local` name (`local`),
  and `ping` its address (`at`). A phone whose computer goes quiet for three seconds asks that name,
  sealed with the same key, and saves the new address. A prompt is never sent twice that way.
  With `TINY_AXE_HOST` set, the address stays as chosen.
- **`TinyAxe.Login`** starts it at login on a Mac, when turned on in the app: a file in
  `~/Library/LaunchAgents` runs Elixir, which waits for a network, starts the same background
  bridge and ends. It runs Elixir and not a script because macOS keeps scripts started at login
  out of the Desktop and Documents folders. Problems go to `~/.tiny-axe/login.log`.
  On Linux the same switch is a systemd service for your user, which runs the bridge itself: from when
  the computer starts, and again after a crash. While it is on, the app starts the bridge through it.
- **`install.sh`** sets up a new computer without sudo. On Linux it brings Erlang, Elixir and Node into
  `~/.local/share/tiny-axe/runtime` where needed, each checked against its publisher's checksum.
- **`TinyAxe.TUI`** is the loop. `TUI.Model` turns keys and news into a new model and a list of
  things to do, and `TUI.View` turns the model into lines; both are pure, so the tests press keys
  and read screens without a terminal. No libraries. Each piece of a line carries what a click or
  the wheel does on it, so the mouse always acts on what is drawn, in any window size.
- **The launcher** puts the terminal in raw mode and restores it even after a crash. To sign in to
  an agent, the app exits with code 10, the launcher runs that agent's own command in the
  terminal, then starts the app again.
  It also keeps the app to one window per computer: `~/.tiny-axe/app` names the open one, and a
  second run leaves its folder in `app-note` for that window and ends.
- **`activity {thread}`** gives it every open session, one of them in full, the latest approvals
  and the phones that connected. Unlike `session`, it doesn't clear "done" or "needs you".
  `close-folder {id}` takes a folder off the list. `start-folder {path}` names the folder the
  phone offers first, which the app sets to the one it was run in. That alone gives agents no
  access; starting a session there does, with the access chosen on the phone.
- Text from agents is stripped of escape codes and control characters before it is drawn.

## Agent adapters

Each agent is a module implementing `TinyAxe.Agent`:

```elixir
@callback run(prompt, cli_session_id | nil, session_pid) ::
            {:ok, text, cli_session_id} | {:error, reason}
```

While it runs it may send the session `{:agent_os_pid, self(), pid}` (so stop can end it) and
`{:agent_partial, self(), text}` (streaming). With agent access it will also send tool calls
and wait for approvals (below). Adding an agent is one module and one line in the bridge's
`agents` map. The phone already lets you pick an agent per session and shows which are
installed and signed in.

| Agent | Program | Run | Stream | Resume | Sign-in check |
| --- | --- | --- | --- | --- | --- |
| Claude (built) | `claude` | `-p --safe-mode --tools "" --strict-mcp-config --disable-slash-commands` | `--output-format stream-json --verbose --include-partial-messages` | `--resume <id>` | `claude auth status` |
| Codex (built) | `codex` | `exec --sandbox read-only --skip-git-repo-check -`, the prompt on stdin | `--json`: each message arrives whole, as an `item.completed` event; the `final_answer` messages are the answer | `exec resume <id>` (keeps its sandbox) | `codex login status` |
| Google (built) | `agy` (Antigravity CLI) | `--disable-slash-commands --sandbox`, the prompt on stdin as one `{"event":"user","message":{"content":…}}` line (`--input-format stream-json`) | `--output-format stream-json`: `text_delta` pieces in `step_update` events; `result.status` must be `SUCCESS` (an error still exits 0) | `--conversation <id>` | `agy login --status` (exit code and sign-in method only; it also prints the account, which is never passed on) |

**Google means `agy`, not `gemini`.** Google replaced Gemini CLI with Antigravity CLI for
free and Google One plans on June 18, 2026. The phone keeps the id and the name Gemini, so
older apps still match. If only the old `gemini` is installed, Settings says to install
Antigravity CLI.

All three adapters share `TinyAxe.Agents.Runner`, which starts the CLI, feeds stdin, reads
JSON lines, passes on the text so far and kills the CLI on stop, timeout or oversize output.
In a project folder it also talks back: Codex's app-server and Antigravity's ACP server keep
stdin open for JSON-RPC, and every approval, Claude's included, goes through the Runner. It
shows the call on the phone, denies it after 10 minutes without an answer, and stops the
clock while you decide (an agent gets 20 minutes of its own time in a folder, 165 seconds in
chat).
It looks for each CLI in the usual install folders (`~/.local/bin`, `~/.bun/bin`,
`/opt/homebrew/bin` and others) as well as PATH, so a bridge started without your shell's
PATH still finds them.

Each adapter's exact flags and event shapes are checked against the installed CLI when it is
built, the way the Claude stream was: capture one real run, then test the parser against a
script that replays it.

## Do the terms allow this? (checked December 25, 2026)

| | What the provider says | What the bridge does |
| --- | --- | --- |
| **Anthropic** | Subscription sign-in is for Claude Code and Anthropic's apps. Third parties may not offer Claude.ai login or route requests through subscription credentials. A person signing in to the unmodified Claude Code binary with their own plan is allowed. [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance), [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview) | Runs the unmodified `claude` you signed in to. Never touches its tokens. |
| **OpenAI** | `codex exec` reuses the CLI's saved sign-in, and OpenAI documents running Codex "as your Codex account" from trusted private automation, while recommending API keys as the default for automation. `~/.codex/auth.json` is to be treated like a password and not shared. The ChatGPT Terms of Use forbid sharing account credentials and "automatically or programmatically" extracting output. [Authentication](https://learn.chatgpt.com/docs/auth), [Non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode), [CI/CD auth](https://learn.chatgpt.com/docs/auth/ci-cd-auth), [Terms of Use](https://openai.com/policies/terms-of-use/) | Runs the official `codex exec` on your own computer, for you only, and never reads `auth.json`. Nothing found explicitly blesses or forbids a phone front end for it; see the open question below. Offer an API key (`CODEX_API_KEY`) as the alternative. |
| **Google** | The Antigravity terms (Section 6) allow "using the Antigravity CLI in headless mode", "wrapping it with a third-party user interface (e.g., via agent client protocol)" and calling it from another harness. They forbid using its OAuth tokens directly in third-party software, "modifying or bypassing the Antigravity runtime", using it "as a raw model proxy for an external agent loop", and "sharing, pooling, or reselling individual entitlements across multiple users". Violations can suspend your Antigravity access. Gemini CLI's terms say third-party software reaching its services with Gemini CLI OAuth violates its terms. [Antigravity terms](https://antigravity.google/terms), [Headless mode](https://antigravity.google/docs/cli/headless), [ACP](https://antigravity.google/docs/ide/extensions/acp), [Gemini CLI terms](https://geminicli.com/docs/resources/tos-privacy), [InfoWorld, Dec 2 2026](https://infoworld.com/article/4255695/google-limits-antigravity-bans-to-the-coding-tool-spells-out-banned-agent-setups.html) | Runs the unmodified `agy` headless (and later over ACP), as an interface, not as a model proxy for another agent. Never reads `~/.gemini` credentials. Offers a Gemini API key as the alternative. |

Two cautions. Some forum replies from October and November 2026 called any third-party app
that launches `agy` on a consumer plan unsupported; they predate the revised Section 6 and the
posters' staff status couldn't be confirmed, but they show Google enforces automatically.
And none of the three providers mentions a phone or a remote front end specifically.

**Decision:** build Codex and Google on the same pattern as Claude: the official, unmodified
CLI, on your computer, for you. Each adapter also accepts an API key instead of a plan
sign-in, for anyone who wants no doubt. Before Tiny Axe is offered to other people, ask OpenAI
and Google directly (a Secretary task).

## Phone protocol

### Today (version 1)

One route, `POST /v1/chat`. The body is `hex(nonce) ‖ hex(secretbox(json))` under the
computer's key, with `{type: "request", time, body}` inside. The reply is sealed the same way
and names the request's nonce. Requests: `ping`, `chat`, `sessions`, `session`, `turns`, `seen`, `stop`, `unqueue`, `resume`,
`providers`, `folders`, `approve`, `history`, `archive`, `restore`, `rename`, and those for dog ears (below). `archive` moves a
session to History (refused while its agent works), `restore` brings it back, still holding
its agent's own conversation id, and `history` lists those sessions with `started` and `ended`.
A session in History refuses new messages until it is restored. `rename {thread, title}` takes
1 to 120 characters. Sessions and `session` replies carry `started`; `session` also carries
`title`, `updated` and, in History, `ended`. The phone checks a working session every second; `session`
carries `partial` while the agent writes and `approval` while it waits for you.
`ready.features` lists what the bridge supports (`sessions`, `providers`, `background`,
`folders`, `approvals`, `history`, `rename`, `dogears`, `browse`, `activity`, `queue`).

**Reading a chat.** Turns are numbered from 1.

- **`session {thread, after, live}`** returns only the turns after number `after`, with `first`, `last`
  (the newest there is) and `oldest` (the oldest kept). One answer carries the newest 120 KB of them,
  or a single longer turn, so it always fits through the relay along with the status and approval.
- **`turns {thread, before}`** returns the page before a turn, for **earlier messages** and for dog
  ears from further back.
- **`live`** does the same for the reply being written. The answer's `live: {id, from, to}` says where
  `partial` belongs, and the phone hands `{id, at: to}` back next time.
- **`seen {thread, updated}`** says you saw how the session ended; that clears "done" and "needs you",
  unless something newer happened. Reading changes nothing, so a phone that switches networks can
  ask again without losing an error.
- **`unsent`** is the message the agent failed on. The phone puts it back in an empty message box.

**Queueing.** `chat` with `queue` may wait, and then answers `queued` instead of `started`. `"next"`, from
a phone that saw the agent working, goes behind everything there, and is held if the agent failed in the
meantime. `"now"` starts at once, ahead of a held queue, and waits only while three agents are working.
Without `queue` (older phones) a busy session refuses, as before. `session` carries `queue: [{id, text}]`,
with the first 300 characters of each, and `held`; summaries carry `queued`, a count. `unqueue {thread, id}`
takes one back and answers with all of its text; `resume {thread}` lets a held queue go. At most 10 wait per session.

A `session` request without `after` is from an older phone: it gets the whole chat, and asking counts
as having seen it. A newer phone with an older bridge gets no `last`, and takes the whole chat too.

**Dog ears** are pieces of replies saved with the axe, plus the headings that group them into
an outline. `dogears` lists them in order; `dogear {thread, text}` saves a piece,
`dogear-heading {text}` adds a heading, `undogear {id}` removes either, and
`order-dogears {ids}` puts them in a new order. Each answers with the whole list. A piece is
saved as its own Markdown, exactly as it stands in the reply, which is how the phone finds it in
the chat again. It keeps its text when the session is deleted or its older turns are trimmed;
only the link back goes. The phone no longer offers headings; the bridge still accepts them. Up to 500, each up to 20,000 characters.

**What agents are told.** `TinyAxe.Agents.Phone` holds a short note: put things to copy in
their own code block (each has a copy button; the label `copy` makes ordinary text wrap) and
write links as full addresses. Claude gets it through `--append-system-prompt`; Codex and
Antigravity get it above the first message of a new conversation. It is never saved in the
session. Checked with all three real CLIs.

Agent access rides on this version for now:

- **`folders`** returns `{id, name, path, ask}` for each allowed folder, with the path written
  from your home folder (`~/code/app`). `ask` is false for a folder set to run without asking.
- **`chat {folder}`** starts a session in that folder. Later messages leave it out; the session
  keeps its folder, and the bridge checks it is still allowed and still there every time.
- **`session`** adds `folder` (its name) and `approval: {call, tool, summary, detail}`, the first
  tool call waiting for you, and `steps`, one short line for each thing the agent has done this
  turn (the last 40: "read README.md", "run npm test"). Steps come from each CLI's own events:
  Claude's `tool_use` blocks, Codex's `commandExecution` and `fileChange` items, and
  Antigravity's `tool_call` updates. `sessions` marks sessions waiting for you `waiting`, and
  the phone files them under **needs you**.
- **`approve {thread, call, allow}`** answers it. The answer and the call's one-line summary go
  in the `audit` table.

### Version 2: events

Version 1 polls once a second. Version 2 replaces the polling
with an event log, without a second route or a socket, so
every message keeps the same sealing, 90-second window and replay check, and a future relay
only ever has to pass sealed POSTs back and forth.

- **Events.** Each session keeps an append-only, numbered event log (in the `events` table):
  `text` (a piece of the reply), `tool` (a proposed call: id, tool, a short summary, the full
  input), `tool_result` (allowed or denied, and a short outcome), `state`, `error`.
- **`events {thread, after}`** returns every event after that number, waiting up to 20 seconds
  for one to arrive (a long poll). Replies arrive as they happen instead of once a second, and
  without asking again and again.
- **`approve`** stays as it is in version 1.
- **Version check.** A bridge that speaks version 2 adds `events` to `ready.features`. A phone that doesn't see them stays on version 1, and an older phone never
  asks for them, so either side can update first.

Each long poll is a fresh request with a new nonce and a new timestamp, so the replay check is
unchanged.

### How each agent asks for approval

| Agent | Mechanism |
| --- | --- |
| Claude (built) | See below. |
| Codex (built) | `codex app-server`, Codex's JSON-RPC interface for apps. The thread runs in the folder with a read-only sandbox and the `on-request` policy, so reads run on their own and Codex asks (`item/commandExecution/requestApproval`, `item/fileChange/requestApproval`) before anything that writes, uses the network or leaves the sandbox. An approved command runs outside the sandbox, like Claude's. Your own MCP servers and ChatGPT apps are switched off for the thread: the bridge reads only the server names from `config/read`. Replies stream word by word. |
| Google (built) | `agy acp`, the Agent Client Protocol interface Section 6 names. It reads on its own and sends `session/request_permission` (Allow / Deny) before each file change and command. No `--sandbox` in a folder: there, an approved `git add` failed and Antigravity asked four more times before retrying outside it. `session/load` replays the history first, which the bridge skips; after a denial it may end the turn silently, and the session says so. |

**Claude, as built.** In a project folder the bridge runs
`claude -p --restricted --tools Bash,Read,Edit,Write,NotebookEdit,Glob,Grep,WebSearch,WebFetch
--strict-mcp-config --mcp-config <file> --permission-mode default --permission-prompts host
--permission-prompt-tool mcp__tinyaxe__approve`, in that folder.

- `--restricted` confines file tools to the folder, ignores your own Claude settings files (so
  nothing pre-approves a tool), refuses bypass modes, and drops Bash unless `--tools` names it,
  which is why the list is spelled out.
- The only MCP server is `bridge_ex/priv/approve-mcp.mjs`, run with Node. Claude calls its
  `approve` tool before each edit, command or fetch; reading and searching inside the folder
  need no approval.
- The tool connects to a Unix socket the bridge opened for this one run (in a `0700` folder,
  the socket `0600`), proves itself with a random token, and waits. The session shows the
  call on the phone and sends back the answer, and the tool returns `allow` or `deny` to Claude.
- A call nobody answers is denied after 10 minutes (`MCP_TOOL_TIMEOUT` is 11), and stopping the
  session denies it at once. Checked with real Claude: an allowed write made the file, an
  allowed `git status` ran, a denied `rm` left the file, and Claude said it was denied.
- Checked the same way with real Codex (an allowed write, then a denied `rm` in the resumed
  thread) and real Antigravity (an allowed file creation, then a denied `rm` after
  `session/load`).

## Agent access

Built for all three agents.

When starting a session the phone asks where the agent should work: a folder used before, any
other folder in the home folder, or **just chat**. `browse {path}` lists the folders inside one
(`TinyAxe.Folders`), and `open-folder {path, ask}` adds one to the saved list. The home folder
itself, hidden folders and `~/Library` are refused, and links are resolved first, so none leads
outside. The computer can manage the same list with `--allow`, `--trust`, `--remove` and
`--folders`, and may allow folders outside the home folder. The phone app has no way to remove one yet.

Each folder is set to one of two ways of working:

| | Full access (`ask: false`, the phone's usual choice) | Ask first |
| --- | --- | --- |
| Claude | every built-in tool, with your own and the project's settings, skills and hooks; the bridge says yes to each approval request | restricted mode, a fixed list of tools, each edit and command approved on the phone |
| Codex | no sandbox, `approvalPolicy: never` | read-only sandbox, asks before anything that writes |
| Gemini | the bridge says yes to each permission request | each request approved on the phone |
| Time limit | 2 hours a message | 20 minutes, not counting time waiting for you |

Your own MCP servers and connectors stay off for Claude and Codex either way: some reach mail
or money, and with full access nothing would ask first. What agents do with full access goes in
`audit` with `auto` set: approval requests for Claude and Gemini, commands and file changes for
Codex. Checked with all three real CLIs: each wrote a small package, installed a dependency from
the network, ran its tests and committed it, without a question.

The phone asks for Face ID (or the passcode) before turning on full access for a folder, and
before each **allow**; **deny** never does, and a phone with no passcode has nothing to check.
This lives in the app, so the bridge can't tell whether it happened.

### Security pass (December 25, 2026)

Kept simple, as asked. What protects a computer:

- **The key.** Anyone holding the pairing code can run anything on the computer as you: they can
  open any folder in the home folder with full access. This was a choice, for building software
  from the phone. Treat the code like your login password. `--new-code` makes a new key; a bridge started with it refuses the old
  one, so every phone is signed out at once. A running bridge keeps its key until it
  restarts, and `--new-code` refuses to start while one is running (the port check), so
  restart it to rotate.
- **Replays.** Each request carries a nonce and a time, and is refused outside 90 seconds or
  the second time it arrives. That covers `approve` too: a captured approval can't be sent again.
- **Approvals.** An answer only applies to the call and session it names. Claude's approval
  tool reaches the bridge through a socket in a private (`0700`) folder and must show that
  run's random token; anything else is refused without asking the phone. Face ID guards
  **allow** on the phone.
- **Rate limits** (`TinyAxe.Limiter`). Each address gets 600 requests a minute (a phone
  watching a session sends about 120); after 20 requests that fail to open it gets a bare 429
  for the rest of the minute, before anything is decrypted.
- **The audit log.** Every approval decision, by the phone or by a trusted folder.
- **Logs.** Session crash reports leave out the key.

Tests for each are in `bridge_ex/test/security_test.exs` and `access_test.exs`.

## Several computers (built)

Each computer has its own key and its own sessions. The phone stores one pairing per computer
in the Keychain and switches between them; nothing is shared between bridges.

## Away from home

![Phone, relay and Mac](system.png)

At home the phone talks straight to the bridge. Away, both connect out to a small relay
(`relay/`, Elixir, hosted on Fly.io), so no router or firewall changes are needed.

- **The bridge** (`TinyAxe.Relay`) keeps one WebSocket open and reconnects after a lost network or
  a sleep. `w` on the phone screen of the terminal app turns this off and on.
- **Staying awake** (`TinyAxe.Awake`). A sleeping computer can't be reached. `k` on the same screen
  keeps a Mac awake while it is plugged in, with macOS's `caffeinate`, for as long as the bridge runs.
- **The phone** (`src/route.ts`) tries home first, then the computer's name, then the relay. It
  switches in a few seconds when you leave, and checks for home every 30 seconds while away. A
  prompt or an approval is only ever sent once. It learns the relay's address from the bridge, so
  pair at home first.
- **The relay** passes sealed messages on and sealed answers back. It has no key, no database and no
  accounts, and logs no messages. It does see internet addresses, sizes and timing.
- **Mailboxes.** The bridge shows a token hashed from its key; the mailbox's name is a hash of that
  token. The phone can work out the name, but the name alone can't take the bridge's place, and
  neither gives the key away. A replayed message is refused by the bridge, as at home.
- **Limits** (`TinyAxeRelay.Limits`) are per address, per mailbox and per bridge. `RELAY_ALLOW` can
  list the only mailboxes that may connect. `relay/allow <mailbox>` adds one; a computer that isn't on
  the list shows that command, with its mailbox, on its phone screen.

`TINY_AXE_RELAY` names another relay, or none when empty. Mailboxes live in the relay's memory, so it
must run as exactly one machine: `cd relay && fly deploy --ha=false`. Tests: `cd relay && mix test`,
and `bridge_ex/test/relay_test.exs`, which runs the bridge through the real relay.

## Anchors: moving a session to another computer

Example: you start a session on the Mac and want to carry on from the Linux machine.

**What an anchor holds**

- The conversation: title, turns and provider.
- The project: the folder's git remote URL and branch, and the commit it is on.
- Your uncommitted work: a `git diff --binary` of tracked changes plus untracked files, up to a
  size limit.
- Not the agent CLI's own session. Those live inside each CLI on each computer and can't
  move. The new computer starts a fresh CLI session and sends the conversation so far as the
  first prompt's context.

**How it travels: the phone carries it.** The phone is already signed in to both computers,
so it asks the first for `export {thread}`, receives the anchor sealed under that computer's
key, and sends it to the second as `import {anchor}` sealed under the second's key. No new
trust between the computers, and no direct link between them. Above the size limit, the first
computer commits the work to a branch and pushes it (with your approval) and the anchor
carries only the branch name.

**On the phone:** a **move to <computer>** action on a session. The second computer checks out
the branch in the matching allowed folder, applies the changes and opens the session. The
first marks its copy **moved to Linux** and makes it read-only, and the status line shows
where each session is anchored.

Direct bridge-to-bridge handoff (the two computers pairing with each other) is possible later.
It isn't needed while both are on the same phone.

## Not yet decided

- Ask OpenAI and Google whether a personal phone front end for their CLIs on a consumer plan
  is fine (Secretary task).
- Windows: the `/bin/sh` launcher becomes a small helper or `cmd /c` with stdin from the file.
- Whether Anchors should also carry ignored files such as `.env`. Proposed: never.

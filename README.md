# tiny-axe

A terminal UI that helps small local models handle code and writing tasks by
wrapping them in a Jev-style decision layer: **route → generate → check → verify**.

## Repository layout

The application and its hosted website live in this repository:

| Path | Contents |
| --- | --- |
| `lib/`, `config/`, `priv/` | Terminal application, browser tools, and desktop controls |
| `test/`, `eval/` | Application tests and evaluations |
| `web/` | Lobster Attack website, API, and Supabase functions and migrations |
| `docs/` | Design plans and reviews |
| `.worktrees/` | Ignored local feature checkouts; the unmerged SubQ work is in `.worktrees/subq` |

Run Mix commands from the repository root. Run website commands from `web/`;
see [website setup and deployment](web/README.md). The two applications keep
their own dependencies and environment files.

Keep future feature checkouts here instead of creating sibling directories:

```sh
git worktree add .worktrees/my-feature -b my-feature
# After merging and preserving any local-only files:
git worktree remove .worktrees/my-feature
```

On 2026-10-19, the 16 merged sibling checkouts were removed, SubQ was moved
inside this directory, and Lobster Attack was imported into `web/` with its
Git history. The website's pending changes were preserved and included in
the [October 19 build](docs/build-logs/2026-10-19.md).
The local recovery snapshot is in `.git/consolidation/2026-10-19/`: it holds
the original website Git metadata, source snapshot, staged/unstaged patches,
and a bundle of Tiny Axe's pre-consolidation refs. It contains local settings
and is not part of the tracked source.

## Setup

Requirements: Linux, [mise](https://mise.jdx.dev) (pins Elixir 1.19 / Erlang 28 via `mise.toml`), [Ollama](https://ollama.com), and [bubblewrap](https://github.com/containers/bubblewrap) 0.9+ (`bwrap`) for sandboxed code checks and commands. `fd` and `ripgrep` are used when present; `wl-copy`, `xclip` or `xsel` for `ctrl+y`.

```
git clone https://github.com/hightowerbuilds/tiny-axe && cd tiny-axe
mise install
mix deps.get
ollama pull gemma4:e4b-it-qat
cp .env.example .env    # optional: add a TypeSafe key to use Jev as the decider
mix tiny_axe
```

Without a TypeSafe key, decisions come from the local model (`TinyAxe.Decider.Local`); `mix tiny_axe.jev_check` tests a key.

## Running

```
mix tiny_axe                                   # gemma4:e4b-it-qat for everything
mix tiny_axe --model qwen3.5:4b                # different generator
mix tiny_axe --decider jev                     # TypeSafe Jev for decisions (default when TYPESAFE_API_KEY or JEV_API is in .env)
mix tiny_axe --dir ~/code/app                  # where to start (default: your home folder)
```

To install a `tiny-axe` command you can run from any folder:

```
mix tiny_axe.install
cd ~/code/app && tiny-axe          # opens in the folder you run it from
tiny-axe --dir ~/notes --model gemma4:12b-it-qat --decider local
```

tiny-axe needs Ollama. If it isn't running when tiny-axe starts, tiny-axe starts it: through your systemd user service (`systemctl --user start ollama`) if you have one, otherwise by running `ollama serve` in the background (logging to `~/.local/state/tiny-axe/ollama.log`). It's left running when you quit. It also warns you if the configured model isn't downloaded. You can open as many copies of tiny-axe as you like at once.

This builds a release (it carries its own Erlang runtime, so it doesn't need the repo or `mix`) into `~/.local/share/tiny-axe/release`, and a launcher into `~/.local/bin/tiny-axe`. Settings, such as `TYPESAFE_API_KEY=…`, live in `~/.config/tiny-axe/env`; the first install copies this repo's `.env` there. Logs and plan journals go to `~/.local/state/tiny-axe/`. Run the install again after pulling changes. In development, `mix tiny_axe` (which starts in your home folder) or `bin/tiny-axe-dev` (which starts where you run it) run straight from the repo.

The top row contains **Chat**, **Wallet**, **Gemma Search**, **Tokens**, **Remote**, and **Explained**. Click a tab to open its workspace; tabs and toolbar buttons light up on hover in terminals that report mouse movement. Function keys are left to the desktop. The conversation tabs appear underneath only in Chat. Moving between workspaces preserves your selected conversation, unsent drafts, and background work.

- **Chat:** conversations, code, tools, and approvals, with a second row of conversation tabs.
- **Wallet:** masked saved cards, purchase limits and allowed shops, secure Add Card, and Refresh. Opening Wallet does not enable purchases.
- **Gemma Search:** click Words/phrase, Literal, or Ask Gemma, then type a query and press Enter. The toolbar also offers archive Status, background Review on, Pause, and Next results. Search has its own local conversation and draft; no query is sent to a hosted model.
- **Tokens:** the token dashboard as a full page, updated as calls finish. `r` refreshes; arrows and page keys scroll, and left/right pan wide rows.
- **Remote:** connection status, configured account, message queue, Enable, Disable, and Open chat. Enable and Disable change the remembered connection setting; selecting the tab only reads status.

Chat keys: `enter` send · `alt+enter` newline · `esc` cancel · `pgup`/`pgdn` or the mouse wheel scroll (with an empty prompt also `↑`/`↓`, `home`/`end`) · `ctrl+y` copy the newest code block (again for older ones) · `ctrl+z` undo the last file plan · `ctrl+k` compact · `ctrl+t` sidebar · `ctrl+o` next chat · `alt+←`/`alt+→` previous/next chat · `alt+1`…`alt+9` select a conversation tab · `ctrl+l` clear this chat · `ctrl+c` quit. Proposed file edits appear as a diff: `y` accept · `n` skip · `esc` skip the rest · `↑`/`↓` scroll. Accepted edits are saved together as one plan, so `ctrl+z` undoes them.

Drag across any part of the Chat or Gemma Search transcript to highlight it;
releasing the mouse copies it. The wheel extends a drag beyond the current
screen. While selected, the displayed transcript is held steady as background
work continues. `esc` clears the highlight and shows live output again;
`ctrl+c` or `ctrl+y` copies the selection again. With no selection,
`ctrl+c` still quits and `ctrl+y` retains its code-block shortcut.
`ctrl+v` pastes the system clipboard into the prompt without submitting it;
the terminal's usual paste shortcut also works. Copying follows rendered
line breaks and preserves code indentation and complete Unicode characters.

New chats open with a double-bit axe turning in 3D, drawn in ASCII: it's ray-cast at compile time, so the handle is round, the bits are ground thin, and the near side is lit (orange handle, steel head, green edges). You can type right away; the axe gives way to the conversation when you send a message. It also appears beside the initial account setup choices and hides when the terminal is too small to fit it.

Ask it to move, copy, rename, organise or delete files anywhere in your home folder, or to write a document (e.g. "write notes.md in ~/Documents/notes summarising @~/Downloads/talk.txt"). It shows the whole plan, with previews of any files it will write, and does nothing until you press `y`. `ctrl+z` undoes the last plan (after confirming), even after a restart. Deleting means moving to the system Trash (`~/.local/share/Trash`, so your file manager can restore it too); nothing is deleted permanently or overwritten, and hidden folders are off limits. See [docs/plan-file-operations.md](docs/plan-file-operations.md).

Ask it to run commands ("install Vite with the React template in my tiny-app repo", "run the tests") or something only a command can tell ("how much disk space do I have?", "what's using port 4000?", "which node version is installed?", "what changed in git?") and it plans the commands, then runs each one in a bubblewrap sandbox, with the network on and nothing able to wait on a prompt:

- Commands that only look (`ls`, `cat`, `grep`, `find`, `du`, `df`, `ps`, `git status`/`log`/`diff`, `node --version`, … joined only by pipes, `&&`, `||` or `;`, with no redirection into files and no `$(…)`) run straight away without asking, with the whole computer read-only. The list and its rules are in `TinyAxe.Shell.ReadOnly`; anything it doesn't recognise asks.
- Anything else is shown for approval first. Approved commands can change only the folder they run in; other writes in the home folder vanish, except installs into `~/.cargo`, `~/.rustup`, `~/.local/bin`, `~/.local/lib`, `~/.local/share/mise`, `~/go`, `~/.bun`, `~/.deno` and the like, which persist. They can't run in the home folder itself or a hidden folder (started in `~`, the planner names the subfolder, e.g. `code/web`). `sudo` and system package managers are refused.
- Every command has SSH and GPG keys, keyrings, cloud and registry credentials, browser profiles, shell histories and tiny-axe's own settings, state and purchases hidden from it, and secret-looking environment variables removed. Commands see your processes (`ps`), not inside them; `kill`/`pkill` ask first and can't target tiny-axe's own processes.
- Output streams into the transcript; then the model reads it and answers your question (for approved commands, the decider also judges from the output whether it worked). Each run is recorded at the start of the reply ("Ran in ~/x: `df -h` → exit 0"), so later turns know what ran. Commands time out after 10 minutes (`:command_timeout`) and can't be undone with `ctrl+z`. Outside this, answers never claim to have run anything: the verifier checks for that.

The status bar shows how full the model's context window is (`ctx 58%`). Once the conversation reaches half the window (`:compact_at`), the older turns are compacted into a summary (the newest two stay word for word), which appears in a sidebar on the right with a context meter; `ctrl+k` compacts on demand and `ctrl+t` shows or hides the sidebar. The transcript keeps everything, with a marker where the compaction happened.

tiny-axe keeps track of where it is, like a shell: the title shows 📍 and the current folder. Type `cd <folder>` or `pwd` at the prompt to move or check (no model involved). When a request names another folder ("in my tiny-app repo…"), the decider picks it from real folders nearby, and after commands run, the location follows them (e.g. into `web/` after `cd web && npm install`). Every model is told where it is and what's there, relative paths mean "here", and commands run here.

The website account and chat archive are optional. `/account` sets up or shows your account, and `/site` opens its chat archive. Automatic website sync is off by default (`config :tiny_axe, :sync, enabled: true` enables it for ordinary chats). Local memory conversations are always excluded from sync. The site's search tools are remote; use `/memory` for on-machine search. See [docs/plan-lobsterattack.md](docs/plan-lobsterattack.md).

Every question uses the same layout: a coloured banner for how risky it is (green only reads, yellow changes something or leaves the machine, red spends money or can't be taken back), who's asking, what it is, the keys, and the questions waiting behind it. `d` shows everything a tool call would send. The decider's route line above each answer is hidden unless you turn it on with `/route on`.

Ask it to change the desktop and it does it, with the local model taking a fixed path and code checking every step:

- **How it looks:** "make the terminal font bigger", "switch to Tokyo Night", "no gaps between windows and square corners", "put the terminal tabs at the bottom". This covers Omarchy's theme, background, font, text size, display scaling, brightness, night light and the bar; Ghostty's font size, padding, opacity, cursor and tabs; and Hyprland's gaps, borders, rounding, layout, dimming, blur and animations.
- **Sound and devices:** "volume to 30", "mute my mic", "play through my headset", "turn bluetooth off", "power saver profile", "make firefox my default browser".
- **Actions:** "take a screenshot of a region", "open obsidian", "go to github.com", "remind me in 20 minutes to call mum", "restart audio", "lock the screen", "reboot".
- **Packages and services** go through a root helper you install once (`mix tiny_axe.os_setup` prints the two `sudo` commands): "install ripgrep and htop", "uninstall vlc", "update the system", "restart the bluetooth service". It covers the official repos only and takes a snapper snapshot before any package change.
- **Anything else** goes to the agent (Claude Haiku 5.5) with `os_run`, for things like keybindings, window rules, user services and config files. Each command runs outside the sandbox after you approve it. `~/.config` is snapshotted around it, and a Hyprland change that leaves errors is put back.

Gemma never writes a command. It picks items from a typed list and gives values. Code checks each value against the computer's own lists and ranges. Jev reviews any change the request doesn't name outright, and when Gemma falls short, Haiku fills in the same list. Low-risk changes run at once. Bluetooth, wifi, default apps, screen recording, power actions, root actions and anything Jev doubts wait for your y/n. `/look` lists the settings, and `/look undo` puts the last change back, even after a restart or a crash (actions can't be undone). Requests from the site's Chat tab can't change anything. `mix tiny_axe.desktop_eval` scores the route on fixed tasks. See [docs/plan-os-control.md](docs/plan-os-control.md).

Inside Chat, the second row shows conversations, with the active chat highlighted. Click a conversation tab to switch or the `+` button to start an ordinary chat; `/new` also starts one. Each chat keeps its own unsent draft and cursor while you switch, and any work continues in the background. Drafts are held only for this running session, not saved to the archive. Tabs that don't fit stay reachable through the bar's arrow controls or the Chat keyboard shortcuts; the active tab stays visible.

Conversation markers show `●` working, `?` waiting for you, and `!` an error. `🔒` marks a local memory conversation and `🌐` a website remote chat. Search and Remote conversations remain browseable under Chat. The new-chat button opens an ordinary chat even when you are viewing local memory; `/memory` opens the Gemma Search workspace. Returning to Chat restores its previously selected conversation.

Background chats' questions still pop up wherever you are ("asked by chat 1"). Switching tabs does not answer or transfer those questions. Account/card entry and chat-specific confirmation screens hold navigation until you finish or dismiss them. `/chats` lists the chats, `/chat N` switches, and `/chat close` closes the one on screen once it's idle. `esc` cancels only the chat on screen and `ctrl+c` quits them all. The context sidebar remains available with `ctrl+t`.

Every chat is kept on disk in `~/.local/state/tiny-axe/history/`, including command output going forward. Saved text is redacted for card numbers and token-like strings. `/history` lists recent chats and `/history N` reopens one. [History format](docs/plan-history.md).

`/memory` opens a separate **local memory conversation**. Its questions, results, follow-up questions, and answers stay on this machine, including after reopening. It uses its own local Gemma configuration regardless of the app's Claude or Jev settings. `/new` returns to ordinary chat.

- `/memory search graphics card` finds entries containing both words.
- `/memory search "graphics card"` finds consecutive words, ignoring case and separating punctuation.
- `/memory search --literal "C++"` finds the exact characters, including case and punctuation.
- `/memory next` pages through matches; `/memory open N` reads a result and its neighboring entries.
- `/memory ask What GPU did we decide to buy?` asks local Gemma to search and answer with checked source quotes.
- `/memory status` reports archive coverage; `/memory rebuild` rebuilds the index without changing saved chats.
- `/memory review on` starts background Gemma reading. It creates local search notes for new and changed passages and resumes after restarting the app. Review starts off until you enable it.
- `/memory review off` pauses review and keeps completed notes. `/memory review retry` retries failed passages; use `on` to resume if paused.

The SQLite FTS5 index covers full saved messages, across sessions and folders. Direct search works without Ollama or an account. Gemma uses locally verified weights through loopback Ollama; failed inference never falls back to a remote model. Current default: `gemma4:e4b-it-qat`. Hosted Jev is excluded.

Background review reads bounded passages throughout each entry, including long middles. Its generated descriptions, topics, and suggested questions help `/memory ask` find original sources; exact `/memory search` still searches only saved words. Answers quote original text, never generated notes. Foreground app tasks interrupt background review, and `/memory status` shows separate review progress and failures. Review does not train Gemma's weights. Automatic recall in ordinary agent conversations remains a later milestone. [Memory build plan, evaluation, and limitations](docs/plan-local-memory.md).

Run the repeatable synthetic GPU check with `mix run --no-start scripts/memory-review-eval.exs`. It uses only local Gemma and temporary fixture chats, leaving your archive untouched.

Approving from your phone: in the 🌐 remote chat, what needs a yes shows up as a card on the site's Chat tab. Set an approval PIN at the machine first with `/remote pin`.
- **What the phone can approve:** purchases (you also type the exact total), tool calls, sending a request to Claude, and sandboxed commands.
- **What it can't:** desktop and OS changes, a card's PIN or CVC, file plans and edits.
- **How the PIN is checked:** the page sends only a one-time proof made from the PIN, and tiny-axe checks it on this machine. The site never stores the PIN.
- **Wrong PINs:** three wrong tries switch approvals off. `/remote approvals on|off` switches them back on or off.
- **No answer:** a card nobody answers within 9 minutes counts as a no.

See [docs/plan-chrome-purchases.md](docs/plan-chrome-purchases.md) (P3).

**Your Chrome:** `/chrome claude on` (or `/chrome on`) enables the installed
Claude in Chrome extension for Claude-driven tasks. `/chrome off` disables
it; `/chrome status` checks the local CLI, extension and native connector
without reading open tabs. Open Chrome in the extension's profile and sign
in to Claude there. The agent verifies the live connection when it calls
Chrome. The existing action/purchase controls and Home Depot guide also
apply on this path. See [Claude's setup guide](https://code.claude.com/docs/en/chrome).

**Official Codex Chrome extension:** `/chrome codex` explains its current
boundary. [OpenAI documents the extension for desktop-app chats](https://learn.chatgpt.com/docs/chrome-extension);
a supported bridge from Tiny Axe's `codex exec` driver has not been established.
It is not enabled by a Chrome switch. Codex can still use Tiny Axe's
existing browser/MCP tools through its gate.

`/leash on` gives the browser agent a longer leash for the session. Browser actions run without asking, on any site and in your own Chrome too. An order whose checks all pass (what you asked for, the per-order and daily limits, the shop, the card's rules) is placed without asking, with a receipt line afterwards. Commands, a card's PIN and the 🌐 remote chat still ask, and `/leash off` puts the questions back. A purchase request that doesn't name a maximum price uses the per-order limit as its maximum. After an agent's turn, a reply that carries its task on (an address it asked for, "yes", "go on") goes back to the agent, not to a plain answer. See [docs/plan-leash.md](docs/plan-leash.md).

tiny-axe remembers browser paths that didn't work, per site (dead ends). Each failed or unconfirmed action is kept by site, page, action and label for 30 days. Jev judges whether it's a real dead end or a one-off, and two failures make it a dead end. When the agent reaches a site, it's told that site's dead ends, and it can't repeat one that fails again in the same task. `mix tiny_axe.dead_ends` lists them and `mix tiny_axe.dead_ends forget HOST` (or `--all`) forgets them.

Browser agents can retrieve a versioned site guide with `browser_site_guide`.
The first is [Home Depot US](priv/browser/sites/home_depot_us.json): thirteen
proposed operations, eleven decision questions and thirteen acceptance scenarios.
Pass `url: "https://www.homedepot.com"` for its index, or use `workflow` to load
`repair_solution`, `price_comparison` or `tool_reviews` in one call. These
bundles avoid retrieving shared context repeatedly; no end-to-end speedup has
been measured yet. A `capability` such as `check_fulfillment` still retrieves
one operation. Repair research starts with the cause and minimum remedy;
tool comparisons include necessary batteries and chargers; review analysis
keeps variants, incentive labels and sampling limits visible.
The shared driver prompt directs Home Depot tasks to consult it. This is a
documentation seed, with **zero live workflows validated**; its proposed
questions have not been evaluated with Jev or Snap. Retrieval makes no network
or model calls and changes no action or purchase controls. Sources, missing
coverage and the requirements for promoting tested workflows are in the guide.
Image analysis remains deferred. Set `TINY_AXE_SHOPPING_ZIP` to a five-digit
ZIP in your private environment (`~/.config/tiny-axe/env` for the installed
CLI) for a default research location. An explicit task location takes precedence;
the default does not claim that a store is selected or stock is confirmed.

Mention files or folders with `@path` (relative to the project, `~/…` or absolute) to give them to the model. Otherwise the decider picks the project files a request is about.

## How it works

- `TinyAxe.Decider` — behaviour for typed decisions (`:noul`, `:choice`, `:score`), matching Jev's API.
  - `Decider.Local` — reads option probabilities from Ollama token logprobs (one-token completions, run in parallel).
  - `Decider.Jev` — TypeSafe Jev backend, used by default when `TYPESAFE_API_KEY` (or `JEV_API`) is set in `.env`; check the key with `mix tiny_axe.jev_check`.
- `TinyAxe.CodeCheck` — compiles and doctests Elixir/Python answers (public functions with no doctests count as a failure; code that needs a package the sandbox lacks is skipped) inside `TinyAxe.Sandbox` (bubblewrap: read-only root, no network, `/home` hidden, 30s timeout). Skipped, never run unsandboxed, if `bwrap` is missing.
- `TinyAxe.Web` — keyless web search (DuckDuckGo Lite, then Brave, then Bing) and page reading, with headless Chrome for pages that need JavaScript. The Decider decides when a request needs the web (`:web_threshold`) and whether results are on topic; answers cite sources as [1], [2] and end with a source list.
- `TinyAxe.Files` — lists and reads project files, and proposes edits. `@path` mentions are attached; otherwise the Decider decides whether a request is about project files and picks up to 3 from the listing (a pick-one question over the file paths, up to 255 options with Jev). When the Decider says the user wants changes, the model writes whole files in path-labelled code blocks (```` ```elixir lib/foo.ex ````), and the TUI shows each as a diff to approve. Accepted edits run as a journaled plan (like file tasks), so they follow the same rules (inside the project, outside hidden folders), are refused if the file changed since it was read, and can be undone with `ctrl+z`; files too long to show the model in full are never offered.
- `TinyAxe.Organizer` — plans file tasks: the model looks around the home folder and fills a fixed JSON shape (folders to make, copies, moves, files to write); `TinyAxe.Ops` expands and simulates the plan and sends problems back; the Decider reviews each step; documents are written one at a time and checked.
- `TinyAxe.Ops.Runner` / `TinyAxe.Ops.Journal` — carry out approved plans one step at a time, writing each step to a journal on disk (`~/.local/state/tiny-axe/plans/`) before and after it runs. A plan interrupted by any crash is found there at the next start and can be rolled back, continued or kept. Undo restores backups and moves anything it takes away into the plan's `trash/` folder. The last 20 plans (up to 30 days) are kept.
- `TinyAxe.Context` / `TinyAxe.Compactor` — the context meter (real token counts from Ollama, estimates in between calibrated from them) and compaction: the model condenses older turns, folding in any earlier summary, and the Decider checks it keeps what's needed to continue; a weak summary is regenerated once, and one that wouldn't save space is dropped.
- `TinyAxe.Commander` / `TinyAxe.Shell` — plans shell commands (commands, a subfolder to run in, a reply) in a fixed JSON shape and checks them in code (no `sudo` or system package managers, no changing commands in the home folder itself or a hidden folder, no scaffolding into a non-empty folder, nothing that would stop tiny-axe). Read-only plans (`TinyAxe.Shell.ReadOnly`) run at once in the read-only sandbox; others get the decider's review of each command and wait for approval. The same model then reads the output and answers. `TinyAxe.Capabilities` describes all this, from the same lists, to every model that needs to know; `esc` stops a running command and whatever it started.
- `TinyAxe.Location` — the current folder. Only code moves it (`cd`, the decider's pick of a named folder from real candidates, where commands went); models only see it. File reading and editing, relative paths and commands all follow it.
- `TinyAxe.Model.ClaudeCLI` / `TinyAxe.Model.CodexCLI` — Claude (Claude Haiku 5.5, `claude-haiku-5-5`) and Codex models (e.g. `gpt-6-luna`) through `claude -p` and `codex exec` on your subscriptions, never an API key: API-key variables are removed, a call that isn't on the subscription is refused, and both run with no tools, so tiny-axe keeps control of files, commands and the browser. `mix tiny_axe.cli_check` tests them. Roles are set in `config :tiny_axe, :models`; see [docs/plan-browser-and-cli-models.md](docs/plan-browser-and-cli-models.md).
- `TinyAxe.Agent` / `TinyAxe.Tools.Gate` / `TinyAxe.Browser` — requests that need tools go to an agent (Claude Code's loop by default, or Codex, or tiny-axe's own loop for the local model) whose only tools come through tiny-axe's gate: every call is classed (reads run; anything that sends something asks you first; purchases and typing passwords are refused), redacted and journaled. Tools come from tiny-axe's own browser (Chrome via Playwright, in its own profile, never showing card numbers or passwords to a model) and any MCP servers you connect with `mix tiny_axe.mcp add …` (templates for GitHub, memory, fetch and more; secrets from your keyring). Type `tools` in the TUI to see what's connected. A Claude or Codex agent can hand up to 4 independent parts of a request to sub-agents that work at the same time (`TinyAxe.Agent.Dispatch`, the gate's `dispatch_agents`): each has its own gate task, limits, journal and browser tab, asks you through the same queue ("asked by agent 2"), can't buy anything or start more agents, and stops when you cancel. Agents and sub-agents can also run shell commands themselves (`TinyAxe.Agent.ShellTool`, the gate's `shell_run`), under the Commander's rules: commands that only look run at once in the read-only sandbox, and any other shows you the command and its folder and runs only if you say yes, every time. See [docs/plan-browser-and-cli-models.md](docs/plan-browser-and-cli-models.md).
- `TinyAxe.Escalation` — when the local model falls short on evidence (code still failing its check, no answer the verifier accepts, a plan it couldn't make work), tiny-axe can try a bigger model: Claude Haiku 5.5, the only Claude model it uses (`config :tiny_axe, :models, escalate:`). The first time a request would leave your machine, it asks (`y` for the session, `n` to stay local); it stops using Claude once either of its usage windows is 90% used, so your own quota is left for you. `escalate: false` turns it off.
- `TinyAxe.Session` — holds the conversation outside the TUI, so if the TUI crashes its supervisor restarts it with the conversation restored.
- `TinyAxe.Pipeline` — routes the request, streams a response, checks any code (failures go back to the model with the real compiler/test output), then asks the Decider whether it addresses the request, showing it the same web pages and files the model saw; retries below `:accept_threshold`, and if every attempt falls short, answers with the highest-rated one.
- `TinyAxe.TUI` — ExRatatui app. Logs go to `~/.local/state/tiny-axe/tiny_axe.log` because stdout belongs to the TUI.

Requires Ollama running locally. Settings are in `config/config.exs`.

## Design review

See the [harness review](docs/harness-review.md) for an assessment of the methodology,
current reliability gaps, realistic Gemma/Qwen expectations, and a prioritized
implementation and evaluation plan.

## Evaluation

`mix tiny_axe.eval` runs fixed tasks (`eval/tasks.exs`) through the real model
and decider, each in a throwaway home folder, and checks the outcomes
independently of tiny-axe's own judgment: the files a plan leaves, tests
written with the task, required facts, the planned command, and the route.
Summaries go to `eval/results/`. See `mix help tiny_axe.eval` for options
(`--split`, `--only`, `--repeat`, `--model`, `--decider`, `--think`).

Browser policy has its own synthetic classification benchmark:

```
mix tiny_axe.browser_eval                         # scripted replay, no model calls
mix tiny_axe.browser_eval --live --decider jev     # synthetic observations sent to Jev
mix tiny_axe.browser_eval --live --decider local --max-decisions 40
```

Each browser decision tiny-axe makes for real is traced in the task's
`~/.local/state/tiny-axe/tasks/<task>/decisions.jsonl`: the redacted evidence
it was shown, the policy and question versions, which Jev model answered,
the answers, and what the gate then did.

The benchmark executes no browser actions. Replay checks policy composition; live mode
checks classification with the configured decider and excludes injected
outage cases. JSON results include evidence, questions, answers, source hashes,
and budget skips. This is not a complete browser-task success rate; for that,
`mix tiny_axe.browser_task_eval` runs 24 full tasks (development and holdout
sites) through the real agent, gate and browser against local fixture sites,
scoring what the sites actually received (`--driver scripted --decider
scripted` runs offline; `--max-jev-calls` and `--max-tasks` cap a real run). See the
[browser decisions and learning plan](docs/plan-browser-decisions-and-learning.md)
for the build status and remaining work.

## License

MIT; see [LICENSE](LICENSE).

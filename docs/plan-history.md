# Local chat history

Tiny Axe stores chats on disk. Gemma Search builds a SQLite FTS5 index from those files. See [the local memory plan](plan-local-memory.md).

- **In the TUI: browse and reopen.** `/history` lists past chats; reopening one
  brings it back as a chat with its context, and talking continues in it.
- **Messages and activity.** What's kept is what the chat showed: the user's
  messages, tiny-axe's replies, and the activity lines between them (tools
  used, commands run, approvals).
- **Redaction.** Tiny Axe removes card numbers and token-like strings with `TinyAxe.Tools.Redact.secrets/1` before saving.

## Storage format

`<state_dir>/history/`, where `state_dir` is `TinyAxe.Ops.Journal.state_dir/0`
(by default `${XDG_STATE_HOME:-~/.local/state}/tiny-axe`). One file per chat,
`<chat id>.json`, written whole and atomically (a temporary file, then
renamed), readable only by the user (0600). A chat is written once it has a
message from the user, and again whenever what it shows changes.

A chat id is the UTC time the chat started and four hex digits:
`20261011-153012-a1b2`. A session is one launch of tiny-axe, with an id of the
same form.

```json
{
  "version": 2,
  "local_only": false,
  "id": "20261011-153012-a1b2",
  "session": "20261011-152900-77ff",
  "started": "2026-10-11T15:30:12Z",
  "updated": "2026-10-11T15:41:00Z",
  "title": "how much free space do I have?",
  "folder": "~/Desktop/Projects",
  "entries": [
    {"kind": "user", "text": "how much free space do I have?"},
    {"kind": "meta", "text": "🔧 shell_run {\"command\":\"df -h\"} (only reads)"},
    {"kind": "assistant", "text": "You have **105G** free…"}
  ],
  "context": {"history": [{"role": "user", "content": "…"}], "summary": null}
}
```

- `session`: the launch the chat started in. A chat reopened in a later
  launch keeps its id, file and `session`; `updated` moves on.
- `title`: the first line of the chat's first message, at most 80
  characters.
- `folder`: where tiny-axe was when the chat started, as `~/…`.
- `entries`: what the chat showed, in order. `kind` is `user`, `assistant`
  (Markdown), `meta` (activity) or `output` (command, output, status and searchable text).
- `context`: what reopening the chat gives the model (the conversation sent
  to it, and the compacted summary of older turns, if any).
- `local_only` keeps memory conversations local when reopened. Version 1 files are still readable.

## The TUI

- `/history` lists the 20 most recent chats, numbered, newest first;
  `/history N` reopens chat N from that list (or shows it, if it's already
  open); `/history words` lists the chats that have those words.
- A reopened chat opens as a new chat (`/new`), with its transcript and
  context, and goes on writing to the same file.

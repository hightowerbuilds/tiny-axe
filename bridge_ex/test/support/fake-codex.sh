#!/bin/sh
# Stands in for `codex exec --json`, replaying the events a real run printed.
# In a project folder the bridge talks to `app-server` instead: that stand-in is fake-codex-app-server.mjs.
[ "$1" = "app-server" ] && exec node "$(dirname "$0")/fake-codex-app-server.mjs"
prompt=$(cat)
case "$*" in
  "exec --json --sandbox read-only --skip-git-repo-check -") thread=new-thread ;;
  "exec resume --json --skip-git-repo-check old-thread -") thread=old-thread ;;
  *) printf '%s\n' '{"type":"turn.failed","error":{"message":"wrong args"}}'; exit 1 ;;
esac
printf '%s\n' "{\"type\":\"thread.started\",\"thread_id\":\"$thread\"}"
printf '%s\n' '{"type":"turn.started"}'
if [ "${prompt##*)}" = "$(printf '\n\nbreak')" ]; then
  printf '%s\n' '{"type":"turn.failed","error":{"message":"usage limit"}}'
  exit 0
fi
case "$thread:$prompt" in
  "new-thread:(Note from the app"*"copy button"*"--hi there") ;;
  "old-thread:--hi there") ;;
  *) exit 1 ;;
esac
printf '%s\n' '{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"Looking into it.","phase":"commentary"}}'
sleep 0.3
printf '%s\n' '{"type":"item.completed","item":{"id":"item_1","type":"agent_message","text":"Hello 🌲","phase":"final_answer"}}'
printf '%s\n' '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}'

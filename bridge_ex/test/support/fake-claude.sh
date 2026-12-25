#!/bin/sh
# Stands in for the claude CLI: checks how it was started, then streams a reply the way
# `claude -p --output-format stream-json --include-partial-messages` does, splitting one
# event across two writes and pausing between pieces.
prompt=$(cat)
case "$*" in
  *"--include-partial-messages"*"--append-system-prompt"*"copy button"*"--resume abc"*) ;;
  *) printf '%s\n' '{"type":"result","is_error":true,"result":"wrong args","session_id":"x"}'; exit 0 ;;
esac
[ "$prompt" = "--hi there" ] || { printf '%s\n' '{"type":"result","is_error":true,"result":"wrong prompt","session_id":"x"}'; exit 0; }
printf '%s\n' '{"type":"system","subtype":"init"}'
printf '%s\n' '{"type":"stream_event","event":{"type":"message_start"}}'
printf '%s\n' '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hel"}}}'
sleep 0.4
printf '%s' '{"type":"stream_event","event":{"type":"content_block_delta",'
sleep 0.1
printf '%s\n' '"delta":{"type":"text_delta","text":"lo 🌲"}}}'
sleep 0.4
printf '%s\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"Hello 🌲"}]}}'
printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"result":"Hello 🌲\n","session_id":"abc"}'

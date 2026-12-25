#!/bin/sh
# Stands in for `agy --input-format stream-json --output-format stream-json`, replaying the
# events a real run printed: text deltas, a tool step between two answers, and the result.
# In a project folder the bridge talks to `acp` instead: that stand-in is fake-agy-acp.mjs.
[ "$1" = "acp" ] && exec node "$(dirname "$0")/fake-agy-acp.mjs"
input=$(cat)
case "$*" in
  "--input-format stream-json --output-format stream-json --disable-slash-commands --sandbox") id=new-conv ;;
  "--input-format stream-json --output-format stream-json --disable-slash-commands --sandbox --conversation old-conv") id=old-conv ;;
  *) exit 2 ;;
esac
printf '%s\n' "{\"event\":\"init\",\"conversation_id\":\"$id\",\"init\":{\"cwd\":\"/tmp\",\"tools\":[],\"permission_mode\":\"request-review\"}}"
case "$input" in
  *'copy button'*'\n\nbreak"'*)
    printf '%s\n' "{\"event\":\"result\",\"result\":{\"conversation_id\":\"$id\",\"status\":\"ERROR\",\"response\":\"\",\"error\":\"conversation not found\"}}"
    exit 0 ;;
  *'"event":"user"'*) case "$id:$input" in
    # A new conversation starts with the note about the phone; a resumed one is only the prompt.
    new-conv:*'copy button'*'\n\n--hi there"'*) ;; old-conv:*'"content":"--hi there"'*) ;; *) exit 1 ;; esac ;;
  *) exit 1 ;;
esac
printf '%s\n' '{"event":"step_update","step_update":{"step_index":0,"state":"DONE","step_type":"user_input"}}'
printf '%s\n' '{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"Let me "}}'
sleep 0.3
printf '%s\n' '{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"agent_response","text_delta":"check."}}'
printf '%s\n' '{"event":"step_update","step_update":{"step_index":2,"state":"DONE","step_type":"tool","tool_name":"list_dir","tool_info":{"name":"list_dir","parameters":{},"output":"secret.txt"}}}'
printf '%s\n' '{"event":"step_update","step_update":{"step_index":3,"state":"ACTIVE","step_type":"agent_response","text_delta":"Hello 🌲"}}'
sleep 0.3
printf '%s\n' "{\"event\":\"result\",\"result\":{\"conversation_id\":\"$id\",\"status\":\"SUCCESS\",\"response\":\"Let me check.\\n\\nHello 🌲\\n\"}}"

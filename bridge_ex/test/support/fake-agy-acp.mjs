// Stands in for `agy acp`, with the messages a real one sent: a resumed session replays its
// history first, a file write waits for permission, and after a denial it ends without a word.
// Every message it gets is logged to fake-log.jsonl in the folder it runs in.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const out = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const say = text => out({ method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
let prompt;

for await (const line of createInterface({ input: process.stdin })) {
  const m = JSON.parse(line);
  appendFileSync('fake-log.jsonl', line + '\n');
  if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1 } });
  else if (m.method === 'session/new') out({ id: m.id, result: { sessionId: 'folder-session' } });
  else if (m.method === 'session/load') { say('Old history.'); out({ id: m.id, result: null }); }
  else if (m.method === 'session/prompt') {
    prompt = m.id;
    say('Writing notes.');
    out({ method: 'session/update', params: { update: { sessionUpdate: 'tool_call', toolCallId: 'r1', kind: 'read', title: 'File README.md',
      locations: [{ path: process.cwd() + '/README.md' }] } } });
    out({ method: 'session/update', params: { update: { sessionUpdate: 'tool_call', toolCallId: 'c1', kind: 'edit', args: { Path: process.cwd() + '/notes.txt' } } } });
    out({ method: 'session/request_permission', id: 'p1', params: { toolCall: { toolCallId: 'c1', kind: 'edit', name: 'write_file',
      content: [{ type: 'diff', path: process.cwd() + '/notes.txt', newText: 'apples\n' }] },
      options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }] } });
  } else if (m.id === 'p1') {
    if (m.result.outcome.optionId === 'allow') say('Wrote notes.txt.');
    out({ id: prompt, result: { stopReason: 'end_turn' } });
  }
}

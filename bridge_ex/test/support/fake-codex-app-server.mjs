// Stands in for `codex app-server`, with the messages a real one sent: the reply in pieces,
// a file change that waits for approval, and a question Tiny Axe can't answer from the phone.
// Every message it gets is logged to fake-log.jsonl in the folder it runs in.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const out = m => process.stdout.write(JSON.stringify(m) + '\n');
const say = (id, text) => {
  out({ method: 'item/started', params: { item: { type: 'agentMessage', id } } });
  out({ method: 'item/agentMessage/delta', params: { itemId: id, delta: text } });
};

for await (const line of createInterface({ input: process.stdin })) {
  const m = JSON.parse(line);
  appendFileSync('fake-log.jsonl', line + '\n');
  if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'fake' } });
  else if (m.method === 'config/read')
    out({ id: m.id, result: { config: { mcp_servers: { cephalopod: { command: 'cephalopod', env: { TOKEN: 'never-forwarded' } } } } } });
  else if (m.method === 'thread/start' || m.method === 'thread/resume')
    out({ id: m.id, result: { thread: { id: m.params.threadId ?? 'folder-thread' } } });
  else if (m.method === 'turn/start') {
    out({ id: m.id, result: { turn: { id: 'turn-1' } } });
    out({ method: 'item/started', params: { item: { type: 'commandExecution', id: 'c1', command: "/bin/zsh -lc 'cat README.md'",
      commandActions: [{ type: 'read', command: 'cat README.md', name: 'README.md', path: process.cwd() + '/README.md' }] } } });
    say('m1', 'Editing the README.');
    out({ method: 'item/tool/requestUserInput', id: 7, params: {} });
    out({ method: 'item/started', params: { item: { type: 'fileChange', id: 'f1',
      changes: [{ path: process.cwd() + '/README.md', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-old\n+new\n' }] } } });
    out({ method: 'item/fileChange/requestApproval', id: 0, params: { itemId: 'f1', reason: null } });
  } else if (m.id === 0 && m.result) {
    const text = m.result.decision === 'accept' ? 'Changed it.' : 'Left it.';
    say('m2', text);
    out({ method: 'item/completed', params: { item: { type: 'agentMessage', phase: 'final_answer', text } } });
    out({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
  }
}

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createBridge } from '../bridge/server.ts';
import { claudeArgs, type Respond } from '../bridge/claude.ts';
import type { CheckProviders } from '../bridge/providers.ts';
import { MAX_PROMPT, open, seal, type Request } from '../src/protocol.ts';

async function bridge(t: TestContext, respond: Respond, providers?: CheckProviders) {
  const key = randomBytes(32).toString('hex');
  const server = createBridge(key, 'Test Mac', { claude: respond }, providers);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const url = 'http://127.0.0.1:' + addr.port + '/v1/chat';
  const make = (body: Request, time = Date.now()) => seal({ type: 'request', time, body }, key, randomBytes(24));
  const post = (wire: string) => fetch(url, { method: 'POST', body: wire });
  async function request(body: Request) {
    const wire = make(body);
    const response = await post(wire);
    assert.equal(response.status, 200);
    const { packet } = open(await response.text(), key);
    assert.equal(packet.type, 'reply');
    assert.equal(packet.requestId, wire.slice(0, 48));
    return packet.body;
  }
  return { make, post, request };
}

test('paired phone can ping, send Unicode and resume only its own chat', async t => {
  const sessions: (string | undefined)[] = [];
  const api = await bridge(t, async (text, session) => {
    sessions.push(session);
    return { text: 'Reply to ' + text, session: 'mac-only-id' };
  });
  assert.deepEqual(await api.request({ kind: 'ping' }), { kind: 'ready', host: 'Test Mac', features: ['sessions', 'providers'] });
  const prompt = { kind: 'chat', text: '--hi\n🌲 & café' } as const;
  const first = await api.request(prompt);
  assert.equal(first.kind, 'answer');
  assert.notEqual(first.thread, 'mac-only-id');
  assert.equal(first.text, 'Reply to ' + prompt.text);
  assert.equal((await api.request({ ...prompt, thread: 'mac-only-id' })).kind, 'error');
  await api.request({ ...prompt, thread: first.thread });
  await api.request(prompt);
  assert.deepEqual(sessions, [undefined, 'mac-only-id', undefined]);
});

test('rejects stale, invalid and duplicate requests without running Claude twice', async t => {
  let calls = 0;
  const api = await bridge(t, async () => {
    calls++;
    return { text: 'hello', session: 'new' };
  });
  const body = { kind: 'chat', text: 'test' } as const;
  const wire = api.make(body);
  assert.equal((await api.post('invalid')).status, 401);
  assert.equal((await api.post(api.make(body, Date.now() - 120000))).status, 401);
  assert.equal((await api.post(wire)).status, 200);
  assert.equal((await api.post(wire)).status, 401);
  for (const text of [' ', 'a'.repeat(MAX_PROMPT + 1)]) {
    assert.equal((await api.request({ kind: 'chat', text })).kind, 'error');
  }
  assert.equal(calls, 1);
});

test('lists sessions newest first and returns each one’s history', async t => {
  let n = 0;
  const api = await bridge(t, async text => ({ text: 'Re: ' + text, session: 'cli-' + ++n }));
  assert.deepEqual(await api.request({ kind: 'sessions' }), { kind: 'sessions', host: 'Test Mac', sessions: [] });
  const first = await api.request({ kind: 'chat', text: '  Plan the   roof\nschedule ' });
  const second = await api.request({ kind: 'chat', text: 'Second idea', provider: 'claude' });
  assert.ok(first.kind === 'answer' && second.kind === 'answer');
  await api.request({ kind: 'chat', text: 'And the gutters?', thread: first.thread });
  const listed = await api.request({ kind: 'sessions' });
  assert.ok(listed.kind === 'sessions');
  assert.deepEqual(listed.sessions.map(s => [s.id, s.title, s.provider, s.turns]),
    [[first.thread, 'Plan the roof schedule', 'claude', 2], [second.thread, 'Second idea', 'claude', 1]]);
  assert.deepEqual(await api.request({ kind: 'session', thread: first.thread }), {
    kind: 'session', thread: first.thread, provider: 'claude', turns: [
      { prompt: 'Plan the   roof\nschedule', answer: 'Re: Plan the   roof\nschedule' },
      { prompt: 'And the gutters?', answer: 'Re: And the gutters?' },
    ],
  });
  assert.equal((await api.request({ kind: 'session', thread: 'cli-1' })).kind, 'error');
});

test('reports agent status and refuses agents without a chat adapter', async t => {
  let calls = 0;
  const status = [{ id: 'codex', installed: true, signedIn: true, chat: false, detail: 'Signed in with ChatGPT' }] as const;
  const api = await bridge(t, async () => { calls++; return { text: 'x', session: 'y' }; }, async () => [...status]);
  assert.deepEqual(await api.request({ kind: 'providers' }), { kind: 'providers', providers: [...status] });
  assert.equal((await api.request({ kind: 'chat', text: 'hi', provider: 'codex' })).kind, 'error');
  assert.equal(calls, 0);
});

test('session lists stay available while the agent is working', async t => {
  let release!: () => void;
  const api = await bridge(t, () => new Promise(resolve => { release = () => resolve({ text: 'done', session: 's' }); }));
  const pending = api.request({ kind: 'chat', text: 'slow job' });
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal((await api.request({ kind: 'chat', text: 'second' })).kind, 'error');
  assert.deepEqual(await api.request({ kind: 'sessions' }), { kind: 'sessions', host: 'Test Mac', sessions: [] });
  release();
  assert.equal((await pending).kind, 'answer');
});

test('Claude launch is restricted and failure does not expose stderr', async t => {
  assert.deepEqual(claudeArgs(), ['-p', '--safe-mode', '--tools', '', '--strict-mcp-config',
    '--disable-slash-commands', '--output-format', 'json']);
  assert.deepEqual(claudeArgs('id').slice(-2), ['--resume', 'id']);
  const api = await bridge(t, async () => { throw new Error('private message'); });
  const result = await api.request({ kind: 'chat', text: 'hi' });
  assert.equal(result.kind, 'error');
  assert.doesNotMatch(result.message, /private message/);
});

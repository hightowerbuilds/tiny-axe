import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { mailbox, relayAddress, type Reply, type Request } from '../src/protocol.ts';
import { isAway, NotThere, pace, reach, type Place } from '../src/route.ts';

Object.assign(pace, { head: 40, relay: 20, quiet: 60, reads: 400, writes: 100, home: 150 });
const HOME = 'http://10.0.0.5:8787/v1/chat';
const NAME = 'http://mac.local:8787/v1/chat';
const RELAY = 'https://relay.example/v1/m/box';
let n = 0;

// A made-up network: what each URL does, and a record of what was sent where.
function world(at: Record<string, 'up' | 'silent' | 'gone' | string>) {
  const place: Place = { key: 'k' + n++, address: '10.0.0.5:8787', local: 'mac.local', relay: RELAY };
  const sent: string[] = [];
  const moves: string[] = [];
  const send = async (url: string, body: Request, controller: AbortController): Promise<Reply> => {
    sent.push(body.kind + ' ' + url);
    const state = at[url] ?? 'gone';
    if (state === 'silent') {
      await new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(new NotThere('stopped'))));
    }
    if (state === 'gone') throw new NotThere('gone ' + url);
    await delay(2);
    if (state !== 'up' && !state.startsWith('at ')) throw new Error(state);
    if (body.kind === 'ping') return { kind: 'ready', host: 'Mac', at: state.startsWith('at ') ? state.slice(3) : '10.0.0.5:8787' };
    return { kind: 'started', thread: url };
  };
  const ask = (kind: string) => reach(place, { kind } as Request, new AbortController(), send, async a => { moves.push(a); place.address = a; });
  return { at, place, sent, moves, ask, count: (what: string) => sent.filter(x => x === what).length };
}

test('at home everything goes straight to the computer', async () => {
  const w = world({ [HOME]: 'up', [RELAY]: 'up' });
  await w.ask('sessions');
  await w.ask('chat');
  assert.deepEqual(w.sent, ['ping ' + HOME, 'sessions ' + HOME, 'chat ' + HOME]);
  assert.equal(isAway(w.place.key), false);
});

test('away it uses the relay, whether the home address refuses, stays silent or is someone else’s', async () => {
  for (const home of ['gone', 'silent']) {
    const w = world({ [HOME]: home, [NAME]: home, [RELAY]: 'up' });
    assert.deepEqual(await w.ask('chat'), { kind: 'started', thread: RELAY });
    assert.equal(isAway(w.place.key), true);
    assert.equal(w.count('chat ' + RELAY), 1);
    // Once it is known, no more waiting for home.
    const started = Date.now();
    await w.ask('sessions');
    assert.ok(Date.now() - started < 30);
  }
});

test('leaving home in the middle of reading switches over, and coming back switches back', async () => {
  const w = world({ [HOME]: 'up', [RELAY]: 'up' });
  await w.ask('sessions');
  w.at[HOME] = 'silent';
  assert.deepEqual(await w.ask('sessions'), { kind: 'started', thread: RELAY });
  w.at[HOME] = 'up';
  await delay(170);
  await w.ask('sessions');
  await delay(20);
  assert.equal(isAway(w.place.key), false);
  assert.deepEqual(await w.ask('sessions'), { kind: 'started', thread: HOME });
});

test('a prompt is sent once, even when its answer never comes', async () => {
  const w = world({ [HOME]: 'up', [RELAY]: 'up' });
  await w.ask('sessions');
  w.at[HOME] = 'gone';
  await assert.rejects(w.ask('chat'), NotThere);
  assert.equal(w.sent.filter(x => x.startsWith('chat')).length, 1);
  // The next one finds the way first.
  assert.deepEqual(await w.ask('chat'), { kind: 'started', thread: RELAY });
});

test('a new address at home is found by name and saved, before the relay is needed', async () => {
  const moved = 'http://10.0.0.9:8787/v1/chat';
  const w = world({ [NAME]: 'at 10.0.0.9:8787', [moved]: 'up' });
  assert.deepEqual(await w.ask('chat'), { kind: 'started', thread: moved });
  assert.deepEqual(w.moves, ['10.0.0.9:8787']);
  await w.ask('sessions');
  assert.equal(w.sent.at(-1), 'sessions ' + moved);
});

test('with no way through, the most useful reason is shown', async () => {
  await assert.rejects(world({}).ask('sessions'), /gone https:\/\/relay/);
  await assert.rejects(world({ [RELAY]: 'Sign in again' }).ask('sessions'), /Sign in again/);
});

test('the mailbox name matches the bridge’s, and only safe relay addresses are used', () => {
  assert.equal(mailbox('a'.repeat(64)), '3a7f9c2d756883bd6da3a2fcb2ea4c716297d0e92f08f62434cca17137dfd84a');
  assert.equal(relayAddress('https://tiny-axe-relay.fly.dev'), 'https://tiny-axe-relay.fly.dev');
  for (const bad of ['http://relay.example', 'https://a.b/path', 'https://user@a.b', 'ftp://a.b', '', undefined]) assert.equal(relayAddress(bad), undefined);
});

test('a chat whose answer got lost at home is asked for again, and so is saying it was seen', async () => {
  for (const kind of ['session', 'seen', 'turns']) {
    const w = world({ [HOME]: 'up', [RELAY]: 'up' });
    await w.ask('ping');
    w.at[HOME] = w.at[NAME] = 'silent';
    assert.deepEqual(await w.ask(kind), { kind: 'started', thread: RELAY });
    assert.deepEqual([w.count(kind + ' ' + HOME), w.count(kind + ' ' + RELAY)], [1, 1]);
  }
});

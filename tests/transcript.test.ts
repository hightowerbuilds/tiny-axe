import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Reply, SessionState } from '../src/protocol.ts';
import { earlier, EMPTY, last, newer, SILENT, written } from '../src/transcript.ts';

type SessionReply = Extract<Reply, { kind: 'session' }>;
const turns = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ prompt: 'p' + (from + i), answer: 'a' }));
const reply = (more: Partial<SessionReply>, state: SessionState = 'idle'): SessionReply =>
  ({ kind: 'session', thread: 't', provider: 'claude', turns: [], state, ...more });
const page = (from: number, to: number, newest: number, oldest = 1) => ({ turns: turns(from, to), first: from, last: newest, oldest });

test('new turns follow on, nothing new changes nothing, and a gap starts over', () => {
  let t = newer(EMPTY, reply(page(8, 10, 10)));
  assert.deepEqual([t.first, last(t), t.oldest], [8, 10, 1]);
  assert.equal(newer(t, reply({ turns: [], first: 11, last: 10, oldest: 1 })), t);
  t = newer(t, reply(page(11, 11, 11)));
  assert.deepEqual(t.turns, turns(8, 11));
  assert.deepEqual(newer(t, reply(page(40, 41, 41, 5))), { turns: turns(40, 41), first: 40, oldest: 5 });
  // An older bridge sends everything, every time.
  assert.deepEqual(newer(t, reply({ turns: turns(1, 2) })), { turns: turns(1, 2), first: 1, oldest: 1 });
});

test('earlier pages go in front, unless they no longer fit, until there are none', () => {
  let t = newer(EMPTY, reply(page(8, 10, 10, 3)));
  t = earlier(t, { kind: 'turns', thread: 't', ...page(5, 7, 10, 3) });
  assert.deepEqual([t.first, t.turns.length, t.oldest], [5, 6, 3]);
  assert.equal(earlier(t, { kind: 'turns', thread: 't', ...page(5, 7, 10, 3) }), t);
  t = earlier(t, { kind: 'turns', thread: 't', turns: [], first: 5, last: 10, oldest: 5 });
  assert.equal(t.oldest, t.first);
});

test('the reply being written grows by what is new, once', () => {
  const live = (partial: string, id: string, from: number, to: number) => reply({ partial, live: { id, from, to } }, 'working');
  let w = written(SILENT, live('Hel', 'a', 0, 3));
  w = written(w, live('lo', 'a', 3, 5));
  assert.equal(w.text, 'Hello');
  assert.equal(written(w, live('lo', 'a', 3, 5)), w);
  assert.equal(written(w, live('Other', 'b', 0, 5)).text, 'Other');
  assert.equal(written(w, reply({ partial: 'Whole' }, 'working')).text, 'Whole');
  assert.equal(written(w, reply({}, 'done')), SILENT);
});

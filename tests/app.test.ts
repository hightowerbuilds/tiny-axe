import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendSpeech, direction, selectionFor } from '../src/controls.ts';
import { decodePair, localAddress } from '../src/protocol.ts';

test('a flick selects an action only in its own direction', () => {
  assert.equal(direction(7, 3), null);
  assert.equal(direction(27, 28), null);
  assert.equal(direction(2, -26), 'up');
  assert.equal(direction(3, 25), 'down');
  assert.equal(selectionFor(direction(-32, 6), false, true), 'undo');
  assert.equal(selectionFor(direction(39, 4), false, false), null);
  assert.equal(selectionFor(direction(39, 4), true, true), 'send');
  assert.equal(selectionFor('left', false, false), null);
  assert.equal(selectionFor(null, true, true), null);
  assert.equal(selectionFor('down', true, true), null);
});

test('dictation preserves the original draft, including intentional line breaks', () => {
  assert.equal(appendSpeech('draft', 'new words'), 'draft new words');
  assert.equal(appendSpeech('draft\n', 'new words'), 'draft\nnew words');
  assert.equal(appendSpeech('', 'hello'), 'hello');
  assert.equal(appendSpeech('draft', ''), 'draft');
});

test('scan accepts just a local address, a port and the per-run pairing key', () => {
  const key = 'a'.repeat(64);
  assert.deepEqual(decodePair('tinyaxe:1:192.168.2.9:8787:' + key), { address: '192.168.2.9:8787', key });
  assert.equal(localAddress('100.64.0.1'), true);
  for (const addr of ['8.8.8.8', '10.0.0.256', '10.0.0.2@example.com', '172.32.0.3', '100.128.0.1', 'localhost']) {
    assert.equal(localAddress(addr), false);
    assert.throws(() => decodePair('tinyaxe:1:' + addr + ':8787:' + key));
  }
  assert.throws(() => decodePair('tinyaxe:1:10.0.0.5:65536:' + key));
  assert.throws(() => decodePair('tinyaxe:1:10.0.0.5:80:' + key.slice(1)));
});

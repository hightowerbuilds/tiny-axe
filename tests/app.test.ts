import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodePair, localAddress } from '../src/protocol.ts';
import { RAMP, ROWS, asciiWord } from '../src/ridges.ts';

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

test('button words are block letters filled with drifting ridge glyphs', () => {
  for (const motion of ['rise', 'sink'] as const) {
    const rows = asciiWord('send', 0.4, motion);
    assert.equal(rows.length, ROWS);
    assert.ok(rows.every(row => [...row].length === 19));
    assert.ok(rows.every(row => [...row].every(ch => ch === ' ' || RAMP.slice(5).includes(ch))));
    assert.notDeepEqual(asciiWord('send', 0, motion), asciiWord('send', 0.5, motion));
  }
  // Same letter shapes whatever the motion: only the glyphs inside them change.
  const shape = (rows: string[]) => rows.map(row => row.replace(/[^ ]/g, '#'));
  assert.deepEqual(shape(asciiWord('done', 1, 'rise')), shape(asciiWord('done', 2, 'sink')));
  assert.deepEqual(shape(asciiWord('done', 0, 'rest')), shape(asciiWord('done', 1, 'rise')));
  assert.ok(asciiWord('send', 3, 'rest').every(row => /^[ ·]+$/.test(row)));
});

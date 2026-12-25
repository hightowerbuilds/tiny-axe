import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodePair, localAddress } from '../src/protocol.ts';
import { stamp } from '../src/time.ts';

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

test('session times read naturally in the phone’s own time zone', () => {
  const now = new Date(2026, 11, 25, 16, 30).getTime();
  assert.equal(stamp(new Date(2026, 11, 25, 9, 4).getTime(), now), '9:04 am');
  assert.equal(stamp(new Date(2026, 11, 25, 0, 15).getTime(), now), '12:15 am');
  assert.equal(stamp(new Date(2026, 11, 25, 12, 0).getTime(), now), '12:00 pm');
  assert.equal(stamp(new Date(2026, 11, 24, 21, 40).getTime(), now), 'yesterday 9:40 pm');
  assert.equal(stamp(new Date(2026, 11, 3, 13, 5).getTime(), now), 'Dec 3, 1:05 pm');
  assert.equal(stamp(new Date(2025, 6, 9, 8, 0).getTime(), now), 'Jul 9 2025, 8:00 am');
  assert.equal(stamp(new Date(2027, 0, 1, 8, 0).getTime(), new Date(2027, 0, 2, 9, 0).getTime()), 'yesterday 8:00 am');
  assert.equal(stamp(new Date(2026, 11, 25, 9, 4).getTime(), now, true), 'Dec 25, 9:04 am');
  assert.equal(stamp(new Date(2026, 11, 24, 21, 40).getTime(), now, true), 'Dec 24, 9:40 pm');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bridgeKey } from '../bridge/identity.ts';

test('the bridge keeps one private key per computer until asked for a new one', t => {
  const dir = join(mkdtempSync(join(tmpdir(), 'tiny-axe-id-')), 'home');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = bridgeKey(false, dir);
  assert.equal(first.created, true);
  assert.match(first.key, /^[a-f0-9]{64}$/);
  if (process.platform !== 'win32') assert.equal(statSync(first.file).mode & 0o777, 0o600);
  const again = bridgeKey(false, dir);
  assert.deepEqual([again.key, again.created], [first.key, false]);
  const fresh = bridgeKey(true, dir);
  assert.equal(fresh.created, true);
  assert.notEqual(fresh.key, first.key);
  assert.equal(bridgeKey(false, dir).key, fresh.key);
});

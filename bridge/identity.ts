// The bridge keeps one secret key per computer, so a phone pairs once and reconnects after
// restarts. It lives in ~/.tiny-axe (or TINY_AXE_HOME), readable only by this user on macOS and Linux.
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function bridgeKey(fresh = false, dir = process.env.TINY_AXE_HOME || join(homedir(), '.tiny-axe')) {
  const file = join(dir, 'bridge-key');
  if (!fresh) {
    try {
      const saved = readFileSync(file, 'utf8').trim();
      if (/^[a-f0-9]{64}$/.test(saved)) return { key: saved, file, created: false };
    } catch { /* No key yet, so make one below. */ }
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const key = randomBytes(32).toString('hex');
  writeFileSync(file, key + '\n', { mode: 0o600 });
  try { chmodSync(file, 0o600); } catch { /* Windows keeps its own file permissions. */ }
  return { key, file, created: true };
}

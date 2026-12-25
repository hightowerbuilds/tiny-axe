import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { hostname, networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import QRCode from 'qrcode';
import { localAddress } from '../src/protocol.ts';
import { claude } from './claude.ts';
import { checkProviders } from './providers.ts';
import { createBridge } from './server.ts';

const interfaces = networkInterfaces();
const addresses = [interfaces.en0, ...Object.values(interfaces)].flat()
  .filter(info => info && info.family === 'IPv4' && !info.internal && localAddress(info.address)
    && !info.address.startsWith('100.'));
const ip = process.env.TINY_AXE_HOST ?? addresses[0]?.address;
if (!ip || !localAddress(ip)) {
  console.error('Connect to a private Wi-Fi network, or set TINY_AXE_HOST to the Mac’s private IPv4 address.');
  process.exit(1);
}
const port = Number(process.env.TINY_AXE_PORT || 8787);
const key = randomBytes(32).toString('hex');
const cwd = mkdtempSync(join(tmpdir(), 'tiny-axe-'));
const server = createBridge(key, hostname().replace(/\.local$/, ''), { claude: claude(cwd) }, checkProviders());
server.on('error', error => {
  console.error(error.message);
  process.exitCode = 1;
});
server.listen(port, ip, async () => {
  const pairing = 'tinyaxe:1:' + ip + ':' + port + ':' + key;
  console.log('Tiny Axe  ·  Join the same Wi-Fi or private VPN. Keep this code private.');
  console.log(await QRCode.toString(pairing, { type: 'terminal', small: true }));
  console.log(pairing);
  console.log('Press Ctrl+C to stop sharing. Restart to rotate the pairing code.');
});
process.on('exit', () => {
  try { rmdirSync(cwd); } catch { /* Leave any CLI-owned files alone. */ }
});

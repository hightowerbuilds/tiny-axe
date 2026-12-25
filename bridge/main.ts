import { mkdtempSync, rmdirSync } from 'node:fs';
import { hostname, networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import QRCode from 'qrcode';
import { localAddress } from '../src/protocol.ts';
import { claude } from './claude.ts';
import { bridgeKey } from './identity.ts';
import { checkProviders } from './providers.ts';
import { createBridge } from './server.ts';

const interfaces = networkInterfaces();
// Prefer the usual Wi-Fi and Ethernet names on macOS and Linux, then anything else private.
const preferred = ['en0', 'en1', 'wlan0', 'wlp2s0', 'eth0', 'enp0s31f6'];
const addresses = [...preferred.map(name => interfaces[name]), ...Object.values(interfaces)].flat()
  .filter(info => info && info.family === 'IPv4' && !info.internal && localAddress(info.address)
    && !info.address.startsWith('100.'));
const ip = process.env.TINY_AXE_HOST ?? addresses[0]?.address;
if (!ip || !localAddress(ip)) {
  console.error('Connect to a private Wi-Fi network, or set TINY_AXE_HOST to this computer’s private IPv4 address.');
  process.exit(1);
}
const port = Number(process.env.TINY_AXE_PORT || 8787);
const { key, created } = bridgeKey(process.argv.includes('--new-code'));
const name = process.env.TINY_AXE_NAME || hostname().replace(/\.(local|lan|home)$/, '');
const cwd = mkdtempSync(join(tmpdir(), 'tiny-axe-'));
const server = createBridge(key, name, { claude: claude(cwd) }, checkProviders());
server.on('error', error => {
  console.error(error.message);
  process.exitCode = 1;
});
server.listen(port, ip, async () => {
  const pairing = 'tinyaxe:1:' + ip + ':' + port + ':' + key;
  console.log(`Tiny Axe bridge on ${name} (${ip}:${port})`);
  if (created) {
    console.log('New pairing code. On your phone, open Tiny Axe and scan it once. Keep it private.');
    console.log(await QRCode.toString(pairing, { type: 'terminal', small: true }));
    console.log(pairing);
  } else {
    console.log('Phones that paired before reconnect on their own.');
    console.log('To add a phone: npm run bridge -- --show-code. To sign out every phone: npm run bridge -- --new-code.');
    if (process.argv.includes('--show-code')) {
      console.log(await QRCode.toString(pairing, { type: 'terminal', small: true }));
      console.log(pairing);
    }
  }
  console.log('Press Ctrl+C to stop.');
});
process.on('exit', () => {
  try { rmdirSync(cwd); } catch { /* Leave any CLI-owned files alone. */ }
});

import { getRandomBytesAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { decodePair, open, seal, type Pair, type Request } from './protocol';

const OLD_PAIR = 'tinyaxe.pair.v1';
const COMPUTERS = 'tinyaxe.computers.v1';

// Every computer this phone has signed in to. The pairing code holds its address and key.
export type Computer = { code: string; name: string };
export type Computers = { list: Computer[]; active: string | null };

// Keychain only exists on iPhone. In a browser preview, computers last until the page reloads.
let memory: string | null = null;
async function read(name: string) {
  return Platform.OS === 'ios' ? SecureStore.getItemAsync(name) : name === COMPUTERS ? memory : null;
}
async function write(value: string) {
  if (Platform.OS !== 'ios') { memory = value; return; }
  await SecureStore.setItemAsync(COMPUTERS, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}

export function keyOf(code: string) { return code.trim().split(':').at(-1) ?? ''; }

export async function loadComputers(): Promise<Computers> {
  const saved = await read(COMPUTERS);
  if (saved) {
    const parsed = JSON.parse(saved) as Computers;
    return { list: parsed.list.filter(c => { try { decodePair(c.code); return true; } catch { return false; } }), active: parsed.active };
  }
  // Phones that paired before computers were remembered by name.
  const old = await read(OLD_PAIR);
  if (!old) return { list: [], active: null };
  const moved = { list: [{ code: old, name: 'computer' }], active: old };
  await write(JSON.stringify(moved));
  if (Platform.OS === 'ios') await SecureStore.deleteItemAsync(OLD_PAIR);
  return moved;
}

export async function saveComputers(next: Computers) {
  await write(JSON.stringify(next));
}

// Adding a computer that was paired before (same key) replaces it, for example after its address changed.
export function addComputer(all: Computers, code: string, name: string): Computers {
  const list = all.list.filter(c => keyOf(c.code) !== keyOf(code));
  return { list: [...list, { code: code.trim(), name }], active: code.trim() };
}

export function removeComputer(all: Computers, code: string): Computers {
  const list = all.list.filter(c => c.code !== code);
  return { list, active: all.active === code ? list[0]?.code ?? null : all.active };
}

export async function exchange(pair: Pair, body: Request, controller: AbortController) {
  const wire = seal({ type: 'request', time: Date.now(), body }, pair.key, await getRandomBytesAsync(24));
  const quick = body.kind !== 'chat' || body.background;
  const timeout = setTimeout(() => controller.abort(), body.kind === 'ping' ? 8000 : quick ? 20000 : 180000);
  try {
    let res: Response;
    try {
      res = await fetch('http://' + pair.address + '/v1/chat', {
        method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: wire, signal: controller.signal,
      });
    } catch {
      throw new Error(controller.signal.aborted ? 'Request stopped. Check your computer before retrying.'
        : 'Can’t reach your computer. Check Wi-Fi and that the Tiny Axe bridge is running.');
    }
    if (res.status === 401) throw new Error('Sign in to this computer again and check that both clocks are right.');
    if (res.status === 429) throw new Error('Your computer is turning away requests for a minute after too many failed ones. Try again shortly.');
    if (!res.ok) throw new Error('The Tiny Axe bridge isn’t answering. Check the pairing code.');
    const { packet } = open(await res.text(), pair.key);
    if (packet.type !== 'reply' || packet.requestId !== wire.slice(0, 48)) throw new Error('Unexpected response from your computer.');
    if (packet.body.kind === 'error') throw new Error(packet.body.message);
    return packet.body;
  } finally {
    clearTimeout(timeout);
  }
}

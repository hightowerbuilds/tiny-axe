import { getRandomBytesAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { decodePair, mailbox, open, relayAddress, seal, type Pair, type Request } from './protocol';
import { NotThere, reach } from './route';

const OLD_PAIR = 'tinyaxe.pair.v1';
const COMPUTERS = 'tinyaxe.computers.v1';

// Every computer this phone has signed in to. The pairing code holds its address and key.
// local is its name on the network (studio.local), to find it by when its address changes.
// relay is where to reach it away from home.
export type Computer = { code: string; name: string; local?: string; relay?: string };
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

// The same computer at a new address. The code is checked like a scanned one, so it stays a private address.
export function moveComputer(all: Computers, key: string, address: string): Computers {
  const code = 'tinyaxe:1:' + address + ':' + key;
  decodePair(code);
  return {
    list: all.list.map(c => keyOf(c.code) === key ? { ...c, code } : c),
    active: all.active && keyOf(all.active) === key ? code : all.active,
  };
}

// What the computer said about itself. Returns the same object when nothing is new.
export function learn(all: Computers, key: string, name: string, local?: string, relay?: string): Computers {
  const now = all.list.find(c => keyOf(c.code) === key);
  const known = local && /^[a-z0-9][a-z0-9-]{0,62}\.local$/i.test(local) ? local : now?.local;
  // Turned off on the computer, it goes away here too.
  const away = relayAddress(relay);
  if (!now || (now.name === name && now.local === known && now.relay === away)) return all;
  return { ...all, list: all.list.map(c => c === now ? { ...c, name, local: known, relay: away } : c) };
}

// Sends one sealed request to a URL and opens the answer.
export async function post(url: string, key: string, body: Request, controller: AbortController) {
  const away = url.includes('/v1/m/');
  const wire = seal({ type: 'request', time: Date.now(), body }, key, await getRandomBytesAsync(24));
  const quick = body.kind !== 'chat' || body.background;
  const timeout = setTimeout(() => controller.abort(), body.kind === 'ping' ? 8000 : quick ? 20000 : 180000);
  try {
    let status: number;
    let text: string;
    try {
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: wire, signal: controller.signal,
      });
      status = res.status;
      text = await res.text();
    } catch {
      throw new NotThere(controller.signal.aborted ? 'Request stopped. Check your computer before retrying.'
        : away ? 'Can’t reach your computer. Check this phone’s connection.'
        : 'Can’t reach your computer. Check Wi-Fi and that the Tiny Axe bridge is running.');
    }
    if (status === 401) throw new Error('Sign in to this computer again and check that both clocks are right.');
    if (status === 429) throw new Error('Your computer is turning away requests for a minute after too many. Try again shortly.');
    if (away && status === 413) throw new Error('That is too long to send away from home.');
    if (away && status !== 200) throw new NotThere('Your computer isn’t connected. Check that it’s on, awake and online, and that Tiny Axe is running.');
    if (status !== 200) throw new NotThere('The Tiny Axe bridge isn’t answering. Check the pairing code.');
    let packet;
    // On another network, something else may have the computer's address.
    try { packet = open(text, key).packet; } catch { throw new NotThere('This computer no longer knows this phone. Pair it again.'); }
    if (packet.type !== 'reply' || packet.requestId !== wire.slice(0, 48)) throw new NotThere('Unexpected response from your computer.');
    if (packet.body.kind === 'error') throw new Error(packet.body.message);
    return packet.body;
  } finally {
    clearTimeout(timeout);
  }
}

export function exchange(pair: Pair, body: Request, controller: AbortController) {
  return post('http://' + pair.address + '/v1/chat', pair.key, body, controller);
}

// Sends a request to a saved computer, at home or away.
export function ask(all: Computers, pair: Pair, body: Request, controller: AbortController, moved: (address: string) => Promise<void>) {
  const saved = all.list.find(c => keyOf(c.code) === pair.key);
  const place = { ...pair, local: saved?.local, relay: saved?.relay && saved.relay + '/v1/m/' + mailbox(pair.key) };
  return reach(place, body, controller, (url, message, c) => post(url, pair.key, message, c), moved);
}

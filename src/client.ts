import { getRandomBytesAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { decodePair, open, seal, type Pair, type Request } from './protocol';

const PAIR = 'tinyaxe.pair.v1';
// Keychain only exists on iPhone. In a browser preview the pairing lasts until the page reloads.
let memory: string | null = null;

export async function savedPair() {
  const code = Platform.OS === 'ios' ? await SecureStore.getItemAsync(PAIR) : memory;
  return code ? decodePair(code) : null;
}

export async function savePair(code: string | null) {
  if (Platform.OS !== 'ios') { memory = code; return; }
  if (!code) return SecureStore.deleteItemAsync(PAIR);
  return SecureStore.setItemAsync(PAIR, code, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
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
      throw new Error(controller.signal.aborted ? 'Request stopped. Check your builder before retrying.'
        : 'Can’t reach your builder. Check Wi-Fi and the Tiny Axe bridge.');
    }
    if (res.status === 401) throw new Error('Scan a fresh code from your builder and check both clocks.');
    if (!res.ok) throw new Error('Builder bridge unavailable. Check the pairing code.');
    const { packet } = open(await res.text(), pair.key);
    if (packet.type !== 'reply' || packet.requestId !== wire.slice(0, 48)) throw new Error('Unexpected response from your builder.');
    if (packet.body.kind === 'error') throw new Error(packet.body.message);
    return packet.body;
  } finally {
    clearTimeout(timeout);
  }
}

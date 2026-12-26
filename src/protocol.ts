import nacl from 'tweetnacl';

export const MAX_PROMPT = 12000;
export const SKEW_MS = 90_000;
export type Pair = { address: string; key: string };
export type ProviderId = 'claude' | 'codex' | 'gemini';
export const PROVIDERS: { id: ProviderId; name: string }[] = [
  { id: 'claude', name: 'Claude' }, { id: 'codex', name: 'Codex' }, { id: 'gemini', name: 'Gemini' },
];
// The bridge records the starting file line for each exact, verified Markdown excerpt.
export type Turn = { prompt: string; answer: string; sourceLines?: Record<string, number> };
// What the bridge knows about each agent CLI. It never reads or forwards their tokens.
export type ProviderStatus = {
  id: ProviderId; installed: boolean; signedIn: boolean; chat: boolean; detail: string;
};
// working: an agent is running. done: it finished and nobody has looked yet.
// failed: it stopped with an error and needs you. idle: seen and waiting for you.
export type SessionState = 'working' | 'done' | 'failed' | 'idle';
export type SessionInfo = {
  id: string; title: string; provider: ProviderId; updated: number; turns: number; state: SessionState;
  // folder: the project folder's name. waiting: the agent is waiting for you to approve a tool call.
  folder?: string; waiting?: boolean;
  // started: the first message. ended: when it moved to History (only there). Older bridges leave both out.
  started?: number; ended?: number;
  // How many messages wait to be sent.
  queued?: number;
};
// A message waiting for its turn. text is only the start of a long one.
export type Queued = { id: string; text: string };
// A project folder agents may work in. path is written from the home folder (~/code/app).
// ask: false is full access: agents act there without asking (older bridges leave it out).
export type Folder = { id: string; name: string; path: string; ask?: boolean };
// A folder seen while looking for one. project: it holds a git repository or a package file.
export type FoundFolder = { name: string; path: string; project: boolean };
// A tool call the agent wants to make: summary is one line (a command, "edit README.md"), detail the rest.
export type Approval = { call: string; tool: string; summary: string; detail: string };
// A piece of a chat saved with the axe (clip), or a heading that groups them into an outline.
// text is the piece's own Markdown, exactly as it stands in the reply, so the phone can find it
// there again. thread is left out once that session is gone; archived means it is in History.
export type DogEar = {
  id: string; kind: 'clip' | 'heading'; text: string; created: number;
  thread?: string; title?: string; provider?: ProviderId; archived?: boolean; sourceLine?: number;
};
export type Request =
  | { kind: 'ping' }
  // background: return at once and keep working after the phone leaves. Without it the reply waits.
  // folder: a Folder id, only when starting a session. Later messages stay in the session's folder.
  // queue: it may wait. next: behind what the agent is doing and what waits already. now: only while the
  // computer is running all the agents it can. Older bridges ignore this and refuse instead.
  | { kind: 'chat'; text: string; thread?: string; provider?: ProviderId; background?: boolean; folder?: string; queue?: 'next' | 'now' }
  // unqueue takes a waiting message back; resume sends the ones held after a failure, a stop or a restart.
  | { kind: 'unqueue'; thread: string; id: string }
  | { kind: 'resume'; thread: string }
  | { kind: 'folders' }
  // browse lists the folders inside path (the home folder without one); open-folder lets agents work in one.
  | { kind: 'browse'; path?: string }
  | { kind: 'open-folder'; path: string; ask: boolean }
  | { kind: 'approve'; thread: string; call: string; allow: boolean }
  | { kind: 'sessions' }
  // after: the last turn the phone has, so only newer ones come. live: how much of the reply being
  // written it has. Asking changes nothing; seen says you saw how the session ended at `updated`.
  | { kind: 'session'; thread: string; after?: number; live?: { id: string; at: number } }
  | { kind: 'seen'; thread: string; updated: number }
  // The turns before this one, a page at a time.
  | { kind: 'turns'; thread: string; before: number }
  | { kind: 'stop'; thread: string }
  // History: archive moves a session there, restore brings it back with its agent's conversation.
  | { kind: 'history' }
  | { kind: 'archive'; thread: string }
  | { kind: 'restore'; thread: string }
  | { kind: 'rename'; thread: string; title: string }
  // Dog ears: every change answers with the whole list.
  | { kind: 'dogears' }
  | { kind: 'dogear'; thread: string; text: string; turn?: number }
  | { kind: 'dogear-heading'; text: string }
  | { kind: 'undogear'; id: string }
  | { kind: 'order-dogears'; ids: string[] }
  | { kind: 'providers' };
export type Reply =
  // local: the computer's name on the network, to find it by when its address changes. at: where it is now.
  // relay: where to reach it away from home, while that is on.
  | { kind: 'ready'; host: string; features?: string[]; local?: string; at?: string; relay?: string }
  | { kind: 'answer'; text: string; thread: string }
  | { kind: 'started'; thread: string }
  | { kind: 'queued'; thread: string }
  | { kind: 'unqueued'; thread: string; text: string }
  | { kind: 'resumed'; thread: string }
  | { kind: 'sessions'; host: string; sessions: SessionInfo[]; local?: string; relay?: string }
  // partial: the reply written so far while the agent works, from bridges that stream.
  | { kind: 'session'; thread: string; provider: ProviderId; turns: Turn[]; state: SessionState; pending?: string; partial?: string;
      error?: string; folder?: string; approval?: Approval; steps?: string[];
      title?: string; started?: number; updated?: number; ended?: number;
      // unsent: a message the agent failed on, to send again. first, last, oldest: the numbers of the
      // first turn here, the newest there is and the oldest kept. live: where partial belongs in the
      // reply being written. Older bridges leave all of these out and send the whole chat.
      unsent?: string; first?: number; last?: number; oldest?: number; live?: { id: string; from: number; to: number };
      // The messages waiting, from bridges that can queue them, and whether they are held until you say so.
      queue?: Queued[]; held?: boolean }
  | { kind: 'turns'; thread: string; turns: Turn[]; first: number; last: number; oldest: number }
  | { kind: 'seen'; thread: string }
  // start: the folder to offer first, where the terminal app was last opened.
  | { kind: 'folders'; folders: Folder[]; start?: { name: string; path: string } }
  | { kind: 'browse'; path: string; up?: string; folders: FoundFolder[] }
  | { kind: 'folder'; folder: Folder }
  | { kind: 'approved'; thread: string; call: string }
  | { kind: 'stopped'; thread: string }
  | { kind: 'history'; sessions: SessionInfo[] }
  | { kind: 'archived'; thread: string }
  | { kind: 'restored'; thread: string }
  | { kind: 'renamed'; thread: string; title: string }
  | { kind: 'dogears'; dogears: DogEar[] }
  | { kind: 'providers'; providers: ProviderStatus[] }
  | { kind: 'error'; message: string };

export function localAddress(host: string) {
  const octets = host.split('.');
  if (octets.length !== 4 || !octets.every(p => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) < 256)) return false;
  const [a, b] = octets.map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b! >= 16 && b! <= 31)
    || (a === 100 && b! >= 64 && b! <= 127) || host === '127.0.0.1';
}

// Only accept private IPv4 hosts. Never use an arbitrary scanned URL as a fetch target.
export function decodePair(code: string): Pair {
  const m = /^tinyaxe:1:([\d.]+):(\d{1,5}):([a-f0-9]{64})$/.exec(code.trim());
  if (!m || !localAddress(m[1]!) || !Number(m[2]) || Number(m[2]) > 65535) {
    throw new Error('Use the pairing code shown by the Tiny Axe bridge on your computer.');
  }
  return { address: m[1] + ':' + Number(m[2]), key: m[3]! };
}

function digest(text: string) {
  return hex(nacl.hash(new TextEncoder().encode(text)).slice(0, 32));
}

// The computer's mailbox at the relay. Its name comes from the key but doesn't give it away.
export function mailbox(key: string) {
  return digest('tiny-axe relay mailbox ' + digest('tiny-axe relay token ' + key));
}

// Relays are always HTTPS, apart from one on this machine for the tests.
export function relayAddress(url: string | undefined) {
  return url && /^(https:\/\/[a-z0-9.-]+(:\d+)?|http:\/\/127\.0\.0\.1:\d+)$/i.test(url) ? url : undefined;
}

export function hex(bytes: Uint8Array) {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function bytes(value: string) {
  if (!value || value.length % 2 || /[^0-9a-f]/.test(value)) throw new Error('Invalid packet.');
  const data = new Uint8Array(value.length / 2);
  for (let i = 0; i < data.length; i++) data[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return data;
}

export type Packet =
  | { type: 'request'; time: number; body: Request }
  | { type: 'reply'; requestId: string; body: Reply };

// Each direction uses a fresh 24-byte random nonce. Replies include the request nonce.
export function seal(packet: Packet, key: string, nonce: Uint8Array) {
  const data = new TextEncoder().encode(JSON.stringify(packet));
  return hex(nonce) + hex(nacl.secretbox(data, nonce, bytes(key)));
}

export function open(wire: string, key: string) {
  const nonce = wire.slice(0, 48);
  const data = nacl.secretbox.open(bytes(wire.slice(48)), bytes(nonce), bytes(key));
  if (!data) throw new Error('This computer no longer knows this phone. Pair it again.');
  const packet: Packet = JSON.parse(new TextDecoder().decode(data));
  return { nonce, packet };
}

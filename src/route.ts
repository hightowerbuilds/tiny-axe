import type { Reply, Request } from './protocol';

// How a request gets to a computer: straight to it at home, or through the relay when away.
// Nothing here knows about keys; `send` seals the request and opens the answer.

export type Place = { key: string; address: string; local?: string; relay?: string };
export type Send = (url: string, body: Request, controller: AbortController) => Promise<Reply>;

// This computer didn't answer there. Any other error came from the computer itself.
export class NotThere extends Error {}

export const pace = {
  // How long home gets before the other ways are tried, and the relay after them.
  head: 1200, relay: 600,
  // How long a request may stay quiet before looking for another way.
  quiet: 3000,
  // How long a way that just worked is trusted: longer for reading, which can be tried again.
  reads: 20000, writes: 5000,
  // While away, how often to see whether you are home again.
  home: 30000,
};

// Asking for these twice does no harm. Anything else is sent once only.
const READS = new Set<Request['kind']>(['ping', 'sessions', 'session', 'seen', 'turns', 'history', 'providers', 'folders', 'browse', 'dogears']);

type Way = { url: string; away: boolean; at: number; looked: number };
const ways = new Map<string, Way>();
const finding = new Map<string, Promise<Way>>();

const direct = (address: string) => 'http://' + address + '/v1/chat';

export function isAway(key: string) { return ways.get(key)?.away ?? false; }

function known(place: Place) {
  const way = ways.get(place.key);
  return way && way.url === (way.away ? place.relay : direct(place.address)) ? way : undefined;
}

type Moved = (address: string) => Promise<void>;

// One ping to the computer by its address, or by its name in case the address changed.
async function tryHome(place: Place, byName: boolean, send: Send, moved: Moved, controller: AbortController): Promise<Way> {
  const at = byName ? place.local + ':' + place.address.split(':')[1] : place.address;
  const reply = await send(direct(at), { kind: 'ping' }, controller);
  if (reply.kind !== 'ready' || (byName && !reply.at)) throw new NotThere('Can’t reach your computer.');
  const address = byName ? reply.at! : place.address;
  if (address !== place.address) await moved(address);
  return { url: direct(address), away: false, at: Date.now(), looked: Date.now() };
}

async function tryRelay(place: Place, send: Send, controller: AbortController): Promise<Way> {
  await send(place.relay!, { kind: 'ping' }, controller);
  return { url: place.relay!, away: true, at: Date.now(), looked: Date.now() };
}

// The first way that answers. Home gets a head start, unless the phone was away a moment ago.
function find(place: Place, send: Send, moved: Moved): Promise<Way> {
  const running = finding.get(place.key);
  if (running) return running;
  const wasAway = known(place)?.away;
  const search = new Promise<Way>((resolve, reject) => {
    const attempts = new Set<AbortController>();
    let left = 1 + (place.local ? 1 : 0) + (place.relay ? 1 : 0);
    let done = false;
    let failure: { error: unknown; weight: number } | undefined;
    const attempt = (go: (controller: AbortController) => Promise<Way>, weight: number, after?: () => void) => {
      if (done) return;
      const controller = new AbortController();
      attempts.add(controller);
      go(controller).then(way => {
        if (done) return;
        done = true;
        attempts.delete(controller);
        attempts.forEach(other => other.abort());
        ways.set(place.key, way);
        resolve(way);
      }, error => {
        attempts.delete(controller);
        // What the computer said beats what the relay said, which beats silence.
        const w = error instanceof NotThere ? weight : 3;
        if (!failure || w > failure.weight) failure = { error, weight: w };
        if (--left === 0 && !done) { done = true; reject(failure.error); }
        after?.();
      });
    };
    const once = (go: () => void) => { let gone = false; return () => { if (!gone) { gone = true; go(); } }; };
    const relay = once(() => { if (place.relay) attempt(c => tryRelay(place, send, c), 2); });
    const others = once(() => {
      if (place.local) { attempt(c => tryHome(place, true, send, moved, c), 0, relay); setTimeout(relay, pace.relay); } else relay();
    });
    attempt(c => tryHome(place, false, send, moved, c), 1, others);
    if (wasAway) { relay(); others(); } else setTimeout(others, pace.head);
  }).finally(() => finding.delete(place.key));
  finding.set(place.key, search);
  return search;
}

// Away, a look at home now and then: back on the same network, the relay isn't needed.
function lookHome(place: Place, way: Way, send: Send, moved: Moved) {
  if (!way.away || Date.now() - way.looked < pace.home) return;
  way.looked = Date.now();
  for (const byName of place.local ? [false, true] : [false]) {
    tryHome(place, byName, send, moved, new AbortController()).then(home => {
      if (ways.get(place.key)?.away) ways.set(place.key, home);
    }, () => undefined);
  }
}

export async function reach(place: Place, body: Request, controller: AbortController, send: Send, moved: Moved): Promise<Reply> {
  if (!place.local && !place.relay) return send(direct(place.address), body, controller);
  const read = READS.has(body.kind);
  let way = known(place);
  if (!way || Date.now() - way.at > (read ? pace.reads : pace.writes)) way = await find(place, send, moved);
  if (controller.signal.aborted) throw new NotThere('Request stopped. Check your computer before retrying.');
  lookHome(place, way, send, moved);

  const worked = (reply: Reply) => { way!.at = Date.now(); return reply; };
  if (!read) {
    try {
      return worked(await send(way.url, body, controller));
    } catch (error) {
      // The next request finds its way again.
      if (error instanceof NotThere && ways.get(place.key) === way) ways.delete(place.key);
      throw error;
    }
  }

  const first = new AbortController();
  controller.signal.addEventListener('abort', () => first.abort());
  const reply = send(way.url, body, first);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const quiet = await Promise.race([
    reply.then(() => false, error => error instanceof NotThere),
    new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(true), pace.quiet); }),
  ]);
  clearTimeout(timer);
  if (!quiet || controller.signal.aborted) return worked(await reply);
  const next = await Promise.race([
    find(place, send, moved).catch(() => null),
    reply.then(() => null, () => new Promise<never>(() => undefined)),
  ]);
  if (!next || next.url === way.url || controller.signal.aborted) return reply;
  first.abort();
  reply.catch(() => undefined);
  return send(next.url, body, controller);
}

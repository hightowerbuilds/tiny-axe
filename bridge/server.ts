import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import {
  MAX_PROMPT, PROVIDERS, SKEW_MS, open, seal,
  type ProviderId, type Reply, type Request, type SessionInfo, type SessionState, type Turn,
} from '../src/protocol.ts';
import type { Respond } from './claude.ts';
import type { CheckProviders } from './providers.ts';

const MAX_SESSIONS = 50;
const MAX_TURNS = 200;
export const MAX_JOBS = 3;
const FAILED = 'The agent could not answer. Check it on this computer before retrying.';

type Session = {
  provider: ProviderId; cli?: string; title: string; turns: Turn[]; updated: number;
  state: SessionState; pending?: string; error?: string; job?: AbortController;
};

export function createBridge(key: string, host: string, agents: Partial<Record<ProviderId, Respond>>,
  providers: CheckProviders = async () => []) {
  const seen = new Map<string, number>();
  // Phones only see handles created during this pairing, never the CLIs' own session IDs.
  const sessions = new Map<string, Session>();

  function list(): SessionInfo[] {
    return [...sessions].map(([id, s]) => ({
      id, title: s.title, provider: s.provider, updated: s.updated, turns: s.turns.length, state: s.state,
    })).sort((a, b) => b.updated - a.updated);
  }

  // Moves a session to the end of the map, so the oldest idle one is evicted first.
  function touch(thread: string, session: Session) {
    session.updated = Date.now();
    sessions.delete(thread);
    sessions.set(thread, session);
    if (sessions.size <= MAX_SESSIONS) return;
    for (const [id, old] of sessions) if (old.state !== 'working') { sessions.delete(id); return; }
  }

  async function chat(body: Extract<Request, { kind: 'chat' }>, res: ServerResponse): Promise<Reply> {
    if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > MAX_PROMPT)
      return { kind: 'error', message: 'Check the length of your draft.' };
    const existing = body.thread === undefined ? undefined : sessions.get(body.thread);
    if (body.thread !== undefined && !existing)
      return { kind: 'error', message: 'This session expired. Start a new one.' };
    const provider = existing?.provider ?? body.provider ?? 'claude';
    const respond = PROVIDERS.some(p => p.id === provider) ? agents[provider] : undefined;
    if (!respond) return { kind: 'error', message: 'Chat with this agent isn’t available on this computer yet.' };
    if (existing?.state === 'working') return { kind: 'error', message: 'This session is still working.' };
    if ([...sessions.values()].filter(s => s.state === 'working').length >= MAX_JOBS)
      return { kind: 'error', message: `This computer is already running ${MAX_JOBS} agents. Try again when one finishes.` };

    const text = body.text.trim();
    const thread = body.thread ?? randomUUID();
    const session: Session = existing ?? { provider, title: text.replace(/\s+/g, ' ').slice(0, 80), turns: [], updated: 0, state: 'idle' };
    const controller = new AbortController();
    Object.assign(session, { state: 'working', pending: text, error: undefined, job: controller });
    touch(thread, session);

    const job = respond(text, session.cli, controller.signal).then(answer => {
      session.cli = answer.session;
      session.turns = [...session.turns, { prompt: text, answer: answer.text }].slice(-MAX_TURNS);
      session.state = 'done';
      return answer.text;
    }, () => {
      session.state = controller.signal.aborted ? 'idle' : 'failed';
      session.error = controller.signal.aborted ? undefined : FAILED;
      return null;
    }).finally(() => {
      session.pending = undefined;
      session.job = undefined;
      if (sessions.get(thread) === session) touch(thread, session);
    });

    if (body.background) return { kind: 'started', thread };

    // Older phones wait for the answer, and leaving cancels it.
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    const answer = await job;
    if (answer === null) {
      if (!session.turns.length) sessions.delete(thread);
      else Object.assign(session, { state: 'idle', error: undefined });
      return { kind: 'error', message: FAILED };
    }
    session.state = 'idle';
    return { kind: 'answer', text: answer, thread };
  }

  async function dispatch(body: Request, res: ServerResponse): Promise<Reply> {
    switch (body?.kind) {
      case 'ping': return { kind: 'ready', host, features: ['sessions', 'providers', 'background'] };
      case 'sessions': return { kind: 'sessions', host, sessions: list() };
      case 'session': {
        const session = typeof body.thread === 'string' ? sessions.get(body.thread) : undefined;
        if (!session) return { kind: 'error', message: 'This session expired. Start a new one.' };
        const reply: Reply = {
          kind: 'session', thread: body.thread, provider: session.provider, turns: session.turns,
          state: session.state, pending: session.pending, error: session.error,
        };
        // Looking at a finished session is what clears it from "done" and "needs you".
        if (session.state === 'done' || session.state === 'failed') Object.assign(session, { state: 'idle', error: undefined });
        return reply;
      }
      case 'stop': {
        const session = typeof body.thread === 'string' ? sessions.get(body.thread) : undefined;
        if (!session) return { kind: 'error', message: 'This session expired. Start a new one.' };
        session.job?.abort();
        return { kind: 'stopped', thread: body.thread };
      }
      case 'providers':
        try { return { kind: 'providers', providers: await providers() }; }
        catch { return { kind: 'error', message: 'Couldn’t check the agents on this computer.' }; }
      case 'chat': return chat(body, res);
      default: return { kind: 'error', message: 'Update the Tiny Axe bridge on this computer.' };
    }
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/plain');
    if (req.method !== 'POST' || req.url !== '/v1/chat' || req.headers.origin) {
      res.writeHead(404).end();
      return;
    }
    try {
      let wire = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        wire += chunk;
        if (wire.length > 160000) { res.writeHead(413).end(); return; }
      }
      const { nonce, packet } = open(wire, key);
      const now = Date.now();
      for (const [id, expiry] of seen) if (expiry < now) seen.delete(id);
      if (packet.type !== 'request' || !Number.isSafeInteger(packet.time) ||
          Math.abs(packet.time - now) > SKEW_MS || seen.has(nonce)) {
        res.writeHead(401).end();
        return;
      }
      seen.set(nonce, packet.time + SKEW_MS);
      const body = await dispatch(packet.body, res);
      res.end(seal({ type: 'reply', requestId: nonce, body }, key, randomBytes(24)));
    } catch {
      res.writeHead(401).end();
    }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  return server;
}

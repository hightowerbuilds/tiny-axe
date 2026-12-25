import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import {
  MAX_PROMPT, PROVIDERS, SKEW_MS, open, seal,
  type ProviderId, type Reply, type Request, type SessionInfo, type Turn,
} from '../src/protocol.ts';
import type { Respond } from './claude.ts';
import type { CheckProviders } from './providers.ts';

const MAX_SESSIONS = 50;
const MAX_TURNS = 200;
type Session = { provider: ProviderId; cli?: string; title: string; turns: Turn[]; updated: number };

export function createBridge(key: string, host: string, agents: Partial<Record<ProviderId, Respond>>,
  providers: CheckProviders = async () => []) {
  const seen = new Map<string, number>();
  // Phones only see handles created during this pairing, never the CLIs' own session IDs.
  const sessions = new Map<string, Session>();
  let busy = false;

  function list(): SessionInfo[] {
    return [...sessions].map(([id, s]) => ({ id, title: s.title, provider: s.provider, updated: s.updated, turns: s.turns.length }))
      .sort((a, b) => b.updated - a.updated);
  }

  async function chat(body: Extract<Request, { kind: 'chat' }>, res: ServerResponse): Promise<Reply> {
    if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > MAX_PROMPT)
      return { kind: 'error', message: 'Check the length of your draft.' };
    const existing = body.thread === undefined ? undefined : sessions.get(body.thread);
    if (body.thread !== undefined && !existing)
      return { kind: 'error', message: 'This session expired. Start a new one.' };
    const provider = existing?.provider ?? body.provider ?? 'claude';
    const respond = PROVIDERS.some(p => p.id === provider) ? agents[provider] : undefined;
    if (!respond) return { kind: 'error', message: 'Chat with this agent isn’t available on your builder yet.' };
    if (busy) return { kind: 'error', message: 'Your builder is still working. Try again shortly.' };
    busy = true;
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const text = body.text.trim();
      const answer = await respond(text, existing?.cli, controller.signal);
      const thread = body.thread ?? randomUUID();
      const session = existing ?? { provider, title: text.replace(/\s+/g, ' ').slice(0, 80), turns: [], updated: 0 };
      session.cli = answer.session;
      session.turns = [...session.turns, { prompt: text, answer: answer.text }].slice(-MAX_TURNS);
      session.updated = Date.now();
      sessions.delete(thread);
      sessions.set(thread, session);
      if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
      return { kind: 'answer', text: answer.text, thread };
    } catch {
      return { kind: 'error', message: 'The agent could not answer. Check it on your builder before retrying.' };
    } finally {
      busy = false;
    }
  }

  async function dispatch(body: Request, res: ServerResponse): Promise<Reply> {
    switch (body?.kind) {
      case 'ping': return { kind: 'ready', host, features: ['sessions', 'providers'] };
      case 'sessions': return { kind: 'sessions', host, sessions: list() };
      case 'session': {
        const session = typeof body.thread === 'string' ? sessions.get(body.thread) : undefined;
        if (!session) return { kind: 'error', message: 'This session expired. Start a new one.' };
        return { kind: 'session', thread: body.thread, provider: session.provider, turns: session.turns };
      }
      case 'providers':
        try { return { kind: 'providers', providers: await providers() }; }
        catch { return { kind: 'error', message: 'Couldn’t check the agents on your builder.' }; }
      case 'chat': return chat(body, res);
      default: return { kind: 'error', message: 'Update Tiny Axe on your builder.' };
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

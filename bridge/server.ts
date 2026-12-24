import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import { MAX_PROMPT, SKEW_MS, open, seal, type Reply, type Request } from '../src/protocol.ts';
import type { Respond } from './claude.ts';

export function createBridge(key: string, host: string, respond: Respond) {
  const seen = new Map<string, number>();
  // Phones only see handles created during this pairing, never arbitrary Claude session IDs.
  const threads = new Map<string, string>();
  let busy = false;
  async function dispatch(body: Request, res: ServerResponse): Promise<Reply> {
    if (body?.kind === 'ping') return { kind: 'ready', host };
    if (body?.kind !== 'chat' || typeof body.text !== 'string' || !body.text.trim() || body.text.length > MAX_PROMPT)
      return { kind: 'error', message: 'Check the length of your draft.' };
    if (body.thread !== undefined && !threads.has(body.thread))
      return { kind: 'error', message: 'This conversation expired. Start a new chat.' };
    if (busy) return { kind: 'error', message: 'Your Mac is still working. Try again shortly.' };
    busy = true;
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const thread = body.thread ?? randomUUID();
      const answer = await respond(body.text, threads.get(thread), controller.signal);
      threads.set(thread, answer.session);
      return { kind: 'answer', text: answer.text, thread };
    } catch {
      return { kind: 'error', message: 'Claude could not answer. Check Claude Code on your Mac before retrying.' };
    } finally {
      busy = false;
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

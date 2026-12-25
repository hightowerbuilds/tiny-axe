import type { Reply, Turn } from './protocol';

// The part of a chat the phone has. Turns are numbered from 1 in the order they happened, and the
// phone holds an unbroken run of them, starting at `first`. `oldest` is the earliest one the
// computer still keeps, so there is more to fetch while it is below `first`.
export type Transcript = { turns: Turn[]; first: number; oldest: number };
export const EMPTY: Transcript = { turns: [], first: 1, oldest: 1 };

export function last(t: Transcript) { return t.first + t.turns.length - 1; }

// Adds what a `session` reply brought. Bridges from before pages send the whole chat every time.
export function newer(t: Transcript, reply: Extract<Reply, { kind: 'session' }>): Transcript {
  if (reply.last === undefined) return { turns: reply.turns, first: 1, oldest: 1 };
  const oldest = reply.oldest ?? 1;
  if (!reply.turns.length) return t.oldest === oldest || !t.turns.length ? t : { ...t, oldest };
  const first = reply.first ?? 1;
  // Turns that don't follow on from these are the newest of many, or another conversation.
  return t.turns.length && first === last(t) + 1
    ? { turns: [...t.turns, ...reply.turns], first: t.first, oldest }
    : { turns: reply.turns, first, oldest };
}

// Adds the page before the first turn here.
export function earlier(t: Transcript, page: Extract<Reply, { kind: 'turns' }>): Transcript {
  if (!page.turns.length) return { ...t, oldest: t.first };
  if (page.first + page.turns.length !== t.first) return t;
  return { turns: [...page.turns, ...t.turns], first: page.first, oldest: page.oldest };
}

// The reply being written. `at` is the computer's own mark for how much of it is here.
export type Live = { text: string; id?: string; at: number };
export const SILENT: Live = { text: '', at: 0 };

export function written(old: Live, reply: Extract<Reply, { kind: 'session' }>): Live {
  if (reply.state !== 'working') return SILENT;
  const { live, partial = '' } = reply;
  if (!live) return { text: partial, at: 0 };
  if (live.from === 0) return { text: partial, id: live.id, at: live.to };
  return live.id === old.id && live.from === old.at ? { text: old.text + partial, id: live.id, at: live.to } : old;
}

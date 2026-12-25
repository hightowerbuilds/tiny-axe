import { PROVIDERS, type ProviderId, type SessionInfo, type Turn } from './protocol';
import { colors } from './theme';

export type OpenSession = { key: string; id?: string; provider: ProviderId; title?: string };

export function providerName(id: ProviderId) {
  return PROVIDERS.find(p => p.id === id)?.name ?? id;
}

export const providerColor: Record<ProviderId, string> = {
  claude: colors.orange, codex: colors.ink, gemini: '#3F6FA8',
};

// Commands shown in Settings. Each runs on the builder, in that agent's own sign-in flow.
export const CONNECT: Record<ProviderId, { install: string; signIn: string; signInNote?: string }> = {
  claude: { install: 'curl -fsSL https://claude.ai/install.sh | bash', signIn: 'claude auth login' },
  codex: { install: 'npm install -g @openai/codex', signIn: 'codex login' },
  gemini: { install: 'npm install -g @google/gemini-cli', signIn: 'gemini', signInNote: 'Then choose Sign in with Google.' },
};

export function ago(time: number, now = Date.now()) {
  const minutes = Math.round((now - time) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes + ' min ago';
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
  const days = Math.round(hours / 24);
  return days + (days === 1 ? ' day ago' : ' days ago');
}

export function titleFor(prompt: string) {
  return prompt.replace(/\s+/g, ' ').trim().slice(0, 80);
}

// Keeps the newest session first, as the builder does.
export function upsert(list: SessionInfo[], id: string, provider: ProviderId, turn: Turn): SessionInfo[] {
  const old = list.find(s => s.id === id);
  const next = { id, provider, title: old?.title ?? titleFor(turn.prompt), updated: Date.now(), turns: (old?.turns ?? 0) + 1 };
  return [next, ...list.filter(s => s.id !== id)];
}

export function demoReply(provider: ProviderId, count: number) {
  return count === 0
    ? 'I got your message. This demo stays on your phone. Pair a builder in Settings to talk to ' + providerName(provider) + '.'
    : 'Message ' + (count + 1) + ' received locally. Flick the joystick up or down to browse your conversation.';
}

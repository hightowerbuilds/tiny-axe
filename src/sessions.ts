import { PROVIDERS, type ProviderId, type Reply, type Request } from './protocol';
import { colors } from './theme';

// folderId: the folder a new session starts in. folder: its name, for showing.
// archived: opened from History, so it shows a reopen button instead of the message box.
export type OpenSession = { key: string; id?: string; provider: ProviderId; title?: string; folderId?: string; folder?: string; archived?: boolean;
  // from: the screen to go back to. find: a dog-eared piece to scroll to.
  from?: 'sessions' | 'history' | 'dog ears'; find?: string };
// Sends a request to the computer in use. Returns null when the pairing changed in the meantime.
export type Ask = (body: Request) => Promise<Reply | null>;

export function providerName(id: ProviderId) {
  return PROVIDERS.find(p => p.id === id)?.name ?? id;
}

export const providerColor: Record<ProviderId, string> = {
  claude: colors.accent, codex: colors.soft, gemini: colors.blue,
};

// Commands shown in Settings. Each runs on the computer, in that agent's own sign-in flow.
export const CONNECT: Record<ProviderId, { install: string; signIn: string; signInNote?: string }> = {
  claude: { install: 'curl -fsSL https://claude.ai/install.sh | bash', signIn: 'claude auth login' },
  codex: { install: 'npm install -g @openai/codex', signIn: 'codex login' },
  // Google's agent is the Antigravity CLI, which replaced Gemini CLI for Google One plans.
  gemini: { install: 'curl -fsSL https://antigravity.google/cli/install.sh | bash', signIn: 'agy login' },
};

// Short, terminal-style ages: now, 4m, 2h, 3d.
export function ago(time: number, now = Date.now()) {
  const minutes = Math.round((now - time) / 60000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return minutes + 'm';
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + 'h';
  return Math.round(hours / 24) + 'd';
}

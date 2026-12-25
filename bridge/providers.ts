import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ProviderId, ProviderStatus } from '../src/protocol.ts';

export type CheckProviders = () => Promise<ProviderStatus[]>;

// Chat runs through these providers today. The others report status until their adapters land.
export const CHAT_PROVIDERS: ProviderId[] = ['claude'];

function run(file: string, args: string[]) {
  return new Promise<{ ok: boolean; out: string; missing: boolean }>(resolve => {
    execFile(file, args, { timeout: 8000, maxBuffer: 200_000, windowsHide: true }, (error, stdout, stderr) => {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      // Some CLIs print status to stderr. Only these short status commands are read this way.
      resolve({ ok: !error, out: String(stdout) + '\n' + String(stderr), missing: code === 'ENOENT' });
    });
  });
}

export function claudeExecutable() {
  const local = join(homedir(), '.local/bin/claude');
  return existsSync(local) ? local : 'claude';
}

async function claude(): Promise<ProviderStatus> {
  const res = await run(claudeExecutable(), ['auth', 'status']);
  if (res.missing) return status('claude', false, false, 'Not installed');
  try {
    const info = JSON.parse(res.out.slice(res.out.indexOf('{'), res.out.lastIndexOf('}') + 1));
    if (!info.loggedIn) return status('claude', true, false, 'Not signed in');
    return status('claude', true, true, info.authMethod === 'claude.ai' ? 'Signed in with your Claude plan' : 'Signed in');
  } catch {
    return status('claude', true, false, 'Couldn’t read sign-in status');
  }
}

async function codex(): Promise<ProviderStatus> {
  const res = await run('codex', ['login', 'status']);
  if (res.missing) return status('codex', false, false, 'Not installed');
  if (!res.ok || /not logged in/i.test(res.out)) return status('codex', true, false, 'Not signed in');
  return status('codex', true, true, /chatgpt/i.test(res.out) ? 'Signed in with ChatGPT' : 'Signed in');
}

async function gemini(): Promise<ProviderStatus> {
  const res = await run('gemini', ['--version']);
  if (res.missing) return status('gemini', false, false, 'Not installed');
  // Only the chosen sign-in method and whether a credentials file exists. Never the token itself.
  const dir = join(homedir(), '.gemini');
  let type = '';
  try {
    const settings = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
    type = settings?.security?.auth?.selectedType ?? settings?.selectedAuthType ?? '';
  } catch { /* No settings yet means Gemini was never set up. */ }
  if (type === 'oauth-personal' && existsSync(join(dir, 'oauth_creds.json')))
    return status('gemini', true, true, 'Signed in with Google');
  if (type === 'gemini-api-key' && process.env.GEMINI_API_KEY) return status('gemini', true, true, 'Using an API key');
  return status('gemini', true, false, 'Not signed in');
}

function status(id: ProviderId, installed: boolean, signedIn: boolean, detail: string): ProviderStatus {
  return { id, installed, signedIn, chat: CHAT_PROVIDERS.includes(id), detail };
}

export function checkProviders(): CheckProviders {
  let cached: { at: number; value: Promise<ProviderStatus[]> } | null = null;
  return () => {
    if (!cached || Date.now() - cached.at > 15000) {
      cached = { at: Date.now(), value: Promise.all([claude(), codex(), gemini()]) };
    }
    return cached.value;
  };
}

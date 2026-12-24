import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type Respond = (text: string, session: string | undefined, signal: AbortSignal) =>
  Promise<{ text: string; session: string }>;

export function claudeArgs(session?: string) {
  return ['-p', '--safe-mode', '--tools', '', '--strict-mcp-config', '--disable-slash-commands',
    '--output-format', 'json', ...(session ? ['--resume', session] : [])];
}

export function claude(directory: string): Respond {
  const local = join(homedir(), '.local/bin/claude');
  const executable = existsSync(local) ? local : 'claude';
  return (prompt, session, signal) => new Promise((resolve, reject) => {
    const child = spawn(executable, claudeArgs(session), {
      cwd: directory, stdio: ['pipe', 'pipe', 'ignore'], signal, timeout: 165000,
    });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.length > 2_000_000) child.kill();
    });
    child.on('error', () => reject(new Error('Claude could not start.')));
    child.stdin.on('error', () => { /* Premature exit is handled by close. */ });
    child.on('close', code => {
      try {
        const res = JSON.parse(output);
        if (code || res.is_error || typeof res.result !== 'string' || !res.result.trim()
            || typeof res.session_id !== 'string' || !res.session_id) throw new Error();
        resolve({ text: res.result.trim(), session: res.session_id });
      } catch {
        reject(new Error('Check Claude Code on your Mac.'));
      }
    });
    child.stdin.end(prompt);
  });
}

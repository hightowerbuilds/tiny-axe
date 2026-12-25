import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createBridge } from '../bridge/server.ts';
import type { Respond } from '../bridge/claude.ts';
import type { CheckProviders } from '../bridge/providers.ts';

// A real bridge with fake agents. The page reaches it through a proxy, because the bridge
// refuses any request that carries a browser Origin. The tests run against the Elixir bridge in
// bridge_ex/; TINY_AXE_BRIDGE=node runs them against the older Node bridge.
const elixir = process.env.TINY_AXE_BRIDGE !== 'node';
let pairing = '';
let hold: Promise<void> | null = null;
const homes: string[] = [];
const bridges: ChildProcess[] = [];

// Keeps every agent working until the returned function is called.
function holdAgents() {
  if (elixir) {
    for (const home of homes) writeFileSync(join(home, 'hold'), '');
    return () => { for (const home of homes) rmSync(join(home, 'hold'), { force: true }); };
  }
  let release!: () => void;
  hold = new Promise(resolve => { release = resolve; });
  return () => release();
}

async function startElixirBridge(name: string) {
  const home = mkdtempSync(join(tmpdir(), 'tiny-axe-ui-'));
  homes.push(home);
  const child = spawn('mix', ['tiny_axe.bridge'], {
    cwd: join(process.cwd(), 'bridge_ex'),
    env: { ...process.env, TINY_AXE_HOME: home, TINY_AXE_HOST: '127.0.0.1', TINY_AXE_PORT: '0',
      TINY_AXE_NAME: name, TINY_AXE_FAKE: '1', MIX_ENV: 'dev' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  bridges.push(child);
  // Keep reading its output after the code appears, so its log never hits a closed pipe.
  return new Promise<string>((resolve, reject) => {
    let out = '';
    child.stdout!.on('data', chunk => {
      out += chunk;
      const code = out.match(/^tinyaxe:1:\S+$/m)?.[0];
      if (code) resolve(code);
    });
    child.once('exit', () => reject(new Error('The Elixir bridge stopped before printing a pairing code:\n' + out)));
  });
}

function proxy(page: Page, port: string) {
  return page.route(`http://127.0.0.1:${port}/**`, async route => {
    const res = await fetch(route.request().url(), { method: 'POST', body: route.request().postData() ?? '' });
    await route.fulfill({ status: res.status, body: await res.text(), headers: { 'access-control-allow-origin': '*' } });
  });
}

async function startBridge(page: Page, name: string) {
  if (elixir) {
    const code = await startElixirBridge(name);
    await proxy(page, code.split(':')[3]!);
    return code;
  }
  const key = randomBytes(32).toString('hex');
  const reply: Respond = async (text, _session, signal) => {
    const stopped = new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped'))));
    await Promise.race([hold ?? delay(250), stopped]);
    return { text: 'Reply to ' + text, session: 'cli' };
  };
  const providers: CheckProviders = async () => [
    { id: 'claude', installed: true, signedIn: true, chat: true, detail: 'Signed in with your Claude plan' },
    { id: 'codex', installed: true, signedIn: true, chat: true, detail: 'Signed in with ChatGPT' },
    { id: 'gemini', installed: false, signedIn: false, chat: false, detail: 'Not installed' },
  ];
  const server = createBridge(key, name, { claude: reply, codex: reply }, providers);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  await proxy(page, String(port));
  return `tinyaxe:1:127.0.0.1:${port}:${key}`;
}
test.beforeEach(async ({ page }) => {
  hold = null;
  pairing = await startBridge(page, 'Test Mac');
});
const servers: Server[] = [];
test.afterEach(() => {
  for (const server of servers.splice(0)) { server.closeAllConnections(); server.close(); }
  for (const child of bridges.splice(0)) child.kill();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

async function pair(page: Page, code = pairing) {
  await page.evaluate(value => navigator.clipboard.writeText(value), code);
  await page.getByRole('button', { name: 'Paste pairing code' }).tap();
}

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

async function open(page: Page) {
  await page.goto('/');
  await expect(page.getByText('npm run bridge')).toBeVisible({ timeout: 60000 });
  await expect(page.getByText(/demo/i)).toHaveCount(0);
  await pair(page);
  await expect(page.getByText('no sessions yet')).toBeVisible();
  await expect(page.getByText('● online')).toBeVisible();
  await expect(page.getByText('▸ Test Mac')).toBeVisible();
  await page.getByRole('button', { name: 'New session' }).tap();
  await page.getByRole('button', { name: 'Claude', exact: true }).tap();
  await expect(page.getByLabel('Message Claude')).toBeVisible();
}

// Type a message the way the keyboard (or its dictation) would, then send it.
async function say(page: Page, text: string) {
  const box = page.getByLabel('Message Claude');
  await box.fill(text);
  await page.getByLabel('Send', { exact: true }).tap();
}

test.describe('sessions', () => {
  test.beforeEach(async ({ page }) => { await open(page); });

  test('type a message, send it, and pick the session up again later', async ({ page }) => {
    const box = page.getByLabel('Message Claude');
    const send = page.getByLabel('Send', { exact: true });
    await expect(page.getByText('what’s on your mind?')).toHaveCount(0);
    await expect(page.getByText(/keyboard/i)).toHaveCount(0);
    await expect(send).toBeDisabled();
    await box.fill('   ');
    await expect(send).toBeDisabled();
    await box.fill('First message');
    await expect(send).toBeEnabled();
    await send.tap();
    await expect(page.getByText('Reply to First message')).toBeVisible();
    await expect(box).toHaveValue('');
    await expect(page.getByLabel('Hide keyboard')).toHaveCount(0);
    // Typing opens the box over the conversation; done puts it back at the bottom.
    await box.focus();
    await expect(page.getByLabel('Hide keyboard')).toBeVisible();
    await expect(page.getByText('Reply to First message')).toHaveCount(0);
    const open = (await box.boundingBox())!;
    expect(open.y).toBeLessThan(200);
    await page.getByLabel('Hide keyboard').tap();
    await expect(page.getByText('Reply to First message')).toBeVisible();
    expect((await box.boundingBox())!.y).toBeGreaterThan(600);
    await say(page, 'Second message');
    await expect(page.getByText('Reply to Second message')).toBeVisible();
    await page.getByLabel('Back to sessions').tap();
    await expect(page.getByText('idle · 1')).toBeVisible();
    const card = page.getByRole('button', { name: /^First message, Claude, idle/ });
    await expect(card).toContainText('2 msgs');
    await card.tap();
    await expect(page.getByText('Reply to First message')).toBeVisible();
    await expect(page.getByText('Reply to Second message')).toBeVisible();
  });

  test('replies show formatted Markdown instead of raw symbols', async ({ page }) => {
    await say(page, '**bold words** and `npm test`\n\n## Steps\n\n- first\n- second\n\n```sh\nnpm run bridge\n```');
    await expect(page.getByText('bold words', { exact: true })).toBeVisible();
    await expect(page.getByText('npm test', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Steps', exact: true })).toBeVisible();
    await expect(page.getByText('•')).toHaveCount(2);
    await expect(page.getByText('npm run bridge', { exact: true })).toBeVisible();
    await expect(page.getByText('Reply to bold words and npm test', { exact: true })).toBeVisible();
  });

  test('an agent keeps working after you leave, then shows as done until viewed', async ({ page }) => {
    const release = holdAgents();
    await say(page, 'Long job');
    await expect(page.getByText(/^claude is (working|writing)…$/)).toBeVisible();
    await expect(page.getByLabel('Stop agent')).toBeVisible();
    await expect(page.getByLabel('Send', { exact: true })).toBeDisabled();
    await page.getByLabel('Back to sessions').tap();
    await expect(page.getByText('working · 1')).toBeVisible();
    release();
    await expect(page.getByText('done · 1')).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: /^Long job, Claude, done/ }).tap();
    await expect(page.getByText('Reply to Long job')).toBeVisible();
    await page.getByLabel('Back to sessions').tap();
    await expect(page.getByText('idle · 1')).toBeVisible();
  });

  test('the reply shows while the agent is still writing it', async ({ page }) => {
    test.skip(!elixir, 'Only the Elixir bridge streams replies.');
    const release = holdAgents();
    await say(page, 'Stream this please');
    // The fake agent has written its first three words and is holding.
    await expect(page.getByText('Reply to Stream', { exact: true })).toBeVisible();
    await expect(page.getByText('claude is writing…')).toBeVisible();
    release();
    await expect(page.getByText('Reply to Stream this please', { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('claude is writing…')).toHaveCount(0);
  });

  test('stop ends a running agent', async ({ page }) => {
    holdAgents();
    await say(page, 'Never ends');
    await page.getByLabel('Stop agent').tap();
    await expect(page.getByLabel('Stop agent')).toHaveCount(0);
    await expect(page.getByLabel('Message Claude')).toBeEditable();
  });

  test('settings lists computers and agents, and a small screen keeps the composer in view', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.getByLabel('Back to sessions').tap();
    await page.getByLabel('Settings', { exact: true }).tap();
    await expect(page.getByText('computers', { exact: true })).toBeVisible();
    await expect(page.getByText(/in use · 127\.0\.0\.1:/)).toBeVisible();
    await expect(page.getByText('Signed in with ChatGPT')).toBeVisible();
    await page.getByLabel('Sessions', { exact: true }).tap();
    await page.getByRole('button', { name: 'New session' }).tap();
    await page.getByRole('button', { name: 'Codex', exact: true }).tap();
    await expect(page.getByLabel('Message Codex')).toBeInViewport();
    await expect(page.getByLabel('Send', { exact: true })).toBeInViewport();
  });
});

test('signs in to a second computer once and switches between them', async ({ page }) => {
  await open(page);
  await page.getByLabel('Back to sessions').tap();
  const linux = await startBridge(page, 'Test Linux');
  await page.getByLabel('Settings', { exact: true }).tap();
  await expect(page.getByText('add a computer')).toBeVisible();
  await pair(page, linux);
  await expect(page.getByText('▸ Test Linux ⇄')).toBeVisible();
  await expect(page.getByText('no sessions yet')).toBeVisible();
  await page.getByRole('button', { name: /Switch computers/ }).tap();
  await page.getByRole('button', { name: 'Use Test Mac' }).tap();
  await expect(page.getByText('▸ Test Mac ⇄')).toBeVisible();
  await page.getByRole('button', { name: /Switch computers/ }).tap();
  await page.getByRole('button', { name: 'Remove Test Linux' }).tap();
  await expect(page.getByRole('button', { name: 'Use Test Linux' })).toHaveCount(0);
  await page.getByLabel('Sessions', { exact: true }).tap();
  await expect(page.getByText('▸ Test Mac')).toBeVisible();
});

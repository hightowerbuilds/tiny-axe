import { test, expect, type Page } from '@playwright/test';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createBridge } from '../bridge/server.ts';
import { open as unseal, seal } from '../src/protocol.ts';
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

// folder: also allow a project folder named "garden", the way you would on the computer.
async function startElixirBridge(name: string, folder = false, relay = '') {
  const home = mkdtempSync(join(tmpdir(), 'tiny-axe-ui-'));
  homes.push(home);
  const cwd = join(process.cwd(), 'bridge_ex');
  const env = { ...process.env, TINY_AXE_HOME: home, TINY_AXE_HOST: '127.0.0.1', TINY_AXE_PORT: '0',
    TINY_AXE_NAME: name, TINY_AXE_FAKE: '1', TINY_AXE_RELAY: relay, MIX_ENV: 'dev' };
  if (folder) {
    mkdirSync(join(home, 'garden'));
    const allowed = spawnSync('mix', ['tiny_axe.bridge', '--allow', join(home, 'garden')], { cwd, env, encoding: 'utf8' });
    if (allowed.status !== 0) throw new Error('Couldn’t allow the folder:\n' + allowed.stderr);
  }
  const child = spawn('mix', ['tiny_axe.bridge'], { cwd, env, stdio: ['ignore', 'pipe', 'inherit'] });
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

async function startBridge(page: Page, name: string, folder = false) {
  if (elixir) {
    const code = await startElixirBridge(name, folder);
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
  await expect(page.getByText('tiny-axe-tui', { exact: true })).toBeVisible({ timeout: 60000 });
  await expect(page.getByText(/demo/i)).toHaveCount(0);
  await pair(page);
  await expect(page.getByText('no sessions yet')).toBeVisible();
  await expect(page.getByText('● online')).toBeVisible();
  await expect(page.getByText('▸ Test Mac')).toBeVisible();
  await page.getByRole('button', { name: 'New session' }).tap();
  await page.getByRole('button', { name: 'Claude', exact: true }).tap();
  if (elixir) await page.getByLabel('Just chat, no folder').tap();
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
    if (elixir) await page.getByLabel('Just chat, no folder').tap();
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

test('Claude works in a project folder and asks before each edit', async ({ page }) => {
  test.skip(!elixir, 'Only the Elixir bridge has project folders.');
  const studio = await startBridge(page, 'Test Studio', true);
  await page.goto('/');
  await expect(page.getByText('tiny-axe-tui', { exact: true })).toBeVisible({ timeout: 60000 });
  await pair(page, studio);
  await expect(page.getByText('▸ Test Studio')).toBeVisible();
  await page.getByRole('button', { name: 'New session' }).tap();
  await page.getByRole('button', { name: 'Claude', exact: true }).tap();
  await expect(page.getByText('where should claude work?')).toBeVisible();
  await page.getByRole('radio', { name: 'ask first' }).tap();
  await expect(page.getByText('waits for your OK')).toBeVisible();
  await page.getByRole('button', { name: 'Work in garden' }).tap();
  await expect(page.getByText(/● claude · garden/)).toBeVisible();

  await say(page, 'edit the readme');
  await expect(page.getByText('claude wants to edit a file')).toBeVisible();
  await expect(page.getByText('edit README.md', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Steps so far: read README.md')).toBeVisible();
  await expect(page.getByText(/- old line/)).toBeVisible();

  // It waits for you even after you leave, and the list says so.
  await page.getByLabel('Back to sessions').tap();
  await expect(page.getByText('needs you · 1')).toBeVisible();
  await expect(page.getByText(/approve ›/)).toBeVisible();
  await page.getByRole('button', { name: /^edit the readme, Claude, in garden, waiting for your OK/ }).tap();
  await page.getByLabel('Allow', { exact: true }).tap();
  await expect(page.getByText('Edited README.md', { exact: true })).toBeVisible({ timeout: 10000 });
  await expect(page.getByText('claude wants to edit a file')).toHaveCount(0);

  await say(page, 'edit it again');
  await page.getByLabel('Deny', { exact: true }).tap();
  await expect(page.getByText('Left README.md alone', { exact: true })).toBeVisible({ timeout: 10000 });
});

test('Codex asks before editing in a project folder too', async ({ page }) => {
  test.skip(!elixir, 'Only the Elixir bridge has project folders.');
  const studio = await startBridge(page, 'Test Studio', true);
  await page.goto('/');
  await expect(page.getByText('tiny-axe-tui', { exact: true })).toBeVisible({ timeout: 60000 });
  await pair(page, studio);
  await page.getByRole('button', { name: 'New session' }).tap();
  await page.getByRole('button', { name: 'Codex', exact: true }).tap();
  await page.getByRole('radio', { name: 'ask first' }).tap();
  await expect(page.getByText('Codex reads on its own')).toBeVisible();
  await page.getByRole('button', { name: 'Work in garden' }).tap();
  await expect(page.getByText(/● codex · garden/)).toBeVisible();
  const box = page.getByLabel('Message Codex');
  await box.fill('edit the readme');
  await page.getByLabel('Send', { exact: true }).tap();
  await expect(page.getByText('codex wants to edit a file')).toBeVisible();
  await page.getByLabel('Deny', { exact: true }).tap();
  await expect(page.getByText('Left README.md alone', { exact: true })).toBeVisible({ timeout: 10000 });
});

test('a session moves to history with its times, reopens where it left off, and can be renamed', async ({ page }) => {
  test.skip(!elixir, 'Only the Elixir bridge keeps a history.');
  await open(page);
  await say(page, 'Plan the garden');
  await expect(page.getByText('Reply to Plan the garden')).toBeVisible();
  await expect(page.getByText(/^started \d+:\d\d (am|pm)$/)).toBeVisible();

  // Double-tap the name to rename it.
  const name = page.getByRole('heading', { name: 'Plan the garden' });
  await name.dblclick();
  const field = page.getByLabel('Session name');
  await expect(field).toBeVisible();
  await field.fill('Garden plan');
  await field.press('Enter');
  await expect(page.getByRole('heading', { name: 'Garden plan' })).toBeVisible();

  // Press and hold in the list to move it to history.
  await page.getByLabel('Back to sessions').tap();
  const row = page.getByRole('button', { name: /^Garden plan, Claude/ });
  await row.hover();
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await page.getByRole('button', { name: 'Move Garden plan to history' }).tap();
  await expect(page.getByText('no sessions yet')).toBeVisible();

  await page.getByLabel('History', { exact: true }).tap();
  const closed = page.getByRole('button', { name: /^Garden plan, Claude, 1 msg, started .+, ended .+/ });
  await expect(closed).toBeVisible();
  await closed.tap();
  await expect(page.getByText('Reply to Plan the garden')).toBeVisible();
  await expect(page.getByText(/^started .+ · ended .+$/)).toBeVisible();
  await expect(page.getByLabel('Message Claude')).toHaveCount(0);
  await page.getByLabel('Reopen session').tap();
  await say(page, 'Add tomatoes');
  await expect(page.getByText('Reply to Add tomatoes')).toBeVisible();
  await page.getByLabel('Back to history').tap();
  await expect(page.getByText('nothing in history')).toBeVisible();

  // From inside a session, too.
  await page.getByLabel('Sessions', { exact: true }).tap();
  await page.getByRole('button', { name: /^Garden plan, Claude/ }).tap();
  await page.getByLabel('Move to history').tap();
  await expect(page.getByText('no sessions yet')).toBeVisible();
});

test('dog-ear pieces of a reply, build an outline from them, and jump back to the chat', async ({ page }) => {
  test.skip(!elixir, 'Only the Elixir bridge keeps dog ears.');
  await open(page);
  const filler = Array.from({ length: 40 }, (_, i) => 'filler ' + i).join('\n\n');
  await say(page, 'garden\n\nWater the tomatoes daily.\n\n- hoe\n- rake\n\n' + filler);
  await expect(page.getByText('filler 39', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Dog-ear: Water the tomatoes daily.' }).tap();
  await expect(page.getByRole('button', { name: 'Remove dog ear: Water the tomatoes daily.' })).toBeVisible();
  await page.getByRole('button', { name: 'Dog-ear: - hoe - rake' }).tap();
  await expect(page.getByRole('button', { name: 'Remove dog ear: - hoe - rake' })).toBeVisible();
  // Tapping again takes it back.
  await page.getByRole('button', { name: 'Dog-ear: filler 3', exact: true }).tap();
  await page.getByRole('button', { name: 'Remove dog ear: filler 3', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Dog-ear: filler 3', exact: true })).toBeVisible();


  // The axe beside the message box counts this chat's dog ears and opens them.
  await page.getByRole('button', { name: '2 dog ears from this chat' }).tap();
  await expect(page.getByLabel(/^Open in chat: Water the tomatoes daily\., from garden/)).toBeVisible();
  await expect(page.getByLabel(/^Move up/)).toHaveCount(0);
  await expect(page.getByText(/^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d\d (am|pm) ›$/)).toHaveCount(2);
  await page.getByLabel('Show all dog ears').tap();
  await expect(page.getByText('Water the tomatoes daily.', { exact: true })).toBeVisible();
  await page.getByLabel('Move up: Water the tomatoes daily.').tap();
  const copied = async () => {
    await page.getByRole('button', { name: 'Copy all dog ears' }).tap();
    return page.evaluate(() => navigator.clipboard.readText());
  };
  await expect.poll(copied, { intervals: [1800] }).toBe('Water the tomatoes daily.\n\n- hoe\n- rake');

  await page.getByLabel('Remove: - hoe - rake').tap();
  await page.getByLabel('Confirm removing: - hoe - rake').tap();
  await expect(page.getByText('rake', { exact: true })).toHaveCount(0);

  await page.getByLabel(/^Open in chat: Water the tomatoes daily\./).tap();
  await expect(page.getByLabel('Message Claude')).toBeVisible();
  await expect(page.getByText('Water the tomatoes daily.', { exact: true })).toBeInViewport();
  await expect(page.getByText('filler 39', { exact: true })).not.toBeInViewport();
  await expect(page.getByRole('button', { name: '1 dog ear from this chat' })).toBeVisible();
  await page.getByLabel('Back to dog ears').tap();
  await expect(page.getByLabel(/^Open in chat: Water the tomatoes daily\./)).toBeVisible();
});

test('a message the agent failed on is back in the box after leaving the chat', async ({ page }) => {
  test.skip(!elixir, 'Only the Elixir bridge keeps it.');
  await open(page);
  const box = page.getByLabel('Message Claude');
  await say(page, 'Water the garden');
  await expect(page.getByText('Reply to Water the garden')).toBeVisible();
  const release = holdAgents();
  await say(page, 'break the fence');
  await expect(page.getByLabel('Stop agent')).toBeVisible();
  await page.getByLabel('Back to sessions').tap();
  await expect(page.getByText('working · 1')).toBeVisible();
  release();
  const card = page.getByRole('button', { name: /^Water the garden, Claude, needs you/ });
  await card.tap({ timeout: 10000 });
  await expect(page.getByText(/The agent could not answer/)).toBeVisible();
  await expect(box).toHaveValue('break the fence');
  // Seen, so it no longer needs you, but the message is still there to send.
  await page.getByLabel('Back to sessions').tap();
  await expect(page.getByText('idle · 1')).toBeVisible();
  await page.getByRole('button', { name: /^Water the garden, Claude, idle/ }).tap();
  await expect(box).toHaveValue('break the fence');
  await box.fill('Mend the fence');
  await page.getByLabel('Send', { exact: true }).tap();
  await expect(page.getByText('Reply to Mend the fence')).toBeVisible();
  await expect(box).toHaveValue('');
});

test('messages sent while the agent works wait in a queue that can be changed', async ({ page }) => {
  test.skip(!elixir, 'Only the Elixir bridge has a queue.');
  await open(page);
  const box = page.getByLabel('Message Claude');
  let release = holdAgents();
  await say(page, 'Dig the bed');
  await expect(page.getByLabel('Stop agent')).toBeVisible();
  for (const text of ['Plant the beans', 'Paint the gate', 'Water it all']) {
    await say(page, text);
    await expect(page.getByLabel('Edit waiting message: ' + text)).toBeVisible();
    await expect(box).toHaveValue('');
  }
  await expect(page.getByText('up next · 3')).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/queue.png' });
  await page.getByLabel('Remove waiting message: Paint the gate').tap();
  await expect(page.getByText('up next · 2')).toBeVisible();
  await page.getByLabel('Edit waiting message: Water it all').tap();
  await expect(box).toHaveValue('Water it all');
  await box.fill('Water the beans');
  await page.getByLabel('Send', { exact: true }).tap();
  await expect(page.getByLabel('Edit waiting message: Water the beans')).toBeVisible();
  // It carries on without the chat open.
  await page.getByLabel('Back to sessions').tap();
  await expect(page.getByText(/2 queued/)).toBeVisible();
  release();
  await page.getByRole('button', { name: /^Dig the bed, Claude, / }).tap();
  for (const text of ['Dig the bed', 'Plant the beans', 'Water the beans']) await expect(page.getByText('Reply to ' + text)).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('Reply to Paint the gate')).toHaveCount(0);
  await expect(page.getByLabel('Messages waiting')).toHaveCount(0);

  // Stopping holds the rest until you send them.
  release = holdAgents();
  await say(page, 'Mow the lawn');
  await expect(page.getByLabel('Stop agent')).toBeVisible();
  await say(page, 'Rake the leaves');
  await expect(page.getByLabel('Edit waiting message: Rake the leaves')).toBeVisible();
  await page.getByLabel('Stop agent').tap();
  await expect(page.getByText(/on hold, not sent yet/)).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/queue-held.png' });
  release();
  await page.getByLabel('Send waiting messages').tap();
  await expect(page.getByText('Reply to Rake the leaves')).toBeVisible();

  // A failure gives the message back without touching what is being written.
  release = holdAgents();
  await say(page, 'break the fence');
  await expect(page.getByLabel('Stop agent')).toBeVisible();
  await box.fill('Half a thought');
  release();
  await expect(box).toHaveValue('Half a thought');
  await page.getByLabel('Hide keyboard').tap();
  await expect(page.getByText('claude couldn’t answer this one')).toBeVisible();
  await page.getByLabel('Edit waiting message: break the fence').tap();
  await expect(box).toHaveValue('Half a thought\n\nbreak the fence');
});

test('a long chat opens at its end, and earlier messages load when asked for or for a dog ear', async ({ page }) => {
  test.skip(!elixir, 'Only the Elixir bridge sends a chat in pages.');
  await open(page);
  await say(page, 'Water the garden');
  await page.getByRole('button', { name: 'Dog-ear: Reply to Water the garden' }).tap();
  for (const text of ['long one', 'long two', 'long three']) {
    await say(page, text);
    await expect(page.getByText(new RegExp('^Reply to ' + text))).toBeVisible();
  }
  await page.getByLabel('Back to sessions').tap();
  await page.getByRole('button', { name: /^Water the garden, Claude, idle, 4 msgs/ }).tap();
  await expect(page.getByText(/^Reply to long three/)).toBeVisible();
  await expect(page.getByText(/^Reply to long two/)).toHaveCount(0);
  const earlier = page.getByLabel('Earlier messages');
  await earlier.tap();
  await expect(page.getByText(/^Reply to long two/)).toHaveCount(1);
  // What was on the screen stays there.
  await expect(page.getByText('❯ long three')).toBeInViewport();
  while (await earlier.count()) { await earlier.tap(); await page.waitForTimeout(300); }
  await expect(page.getByText('Reply to Water the garden', { exact: true })).toHaveCount(1);

  await page.getByLabel('Back to sessions').tap();
  await page.getByRole('tab', { name: 'Dog ears' }).tap();
  await page.getByLabel(/^Open in chat: Reply to Water the garden/).tap();
  await expect(page.getByText('Reply to Water the garden', { exact: true })).toBeInViewport();
});

test('when the folders can’t be loaded it says so, and never starts a chat without one by itself', async ({ page }) => {
  test.skip(!elixir, 'Only the Elixir bridge has folders.');
  await page.goto('/');
  await expect(page.getByText('tiny-axe-tui', { exact: true })).toBeVisible({ timeout: 60000 });
  const code = await startBridge(page, 'Garden Mac', true);
  const [, , , port, key] = code.split(':');
  let lost = true;
  await page.route(`http://127.0.0.1:${port}/**`, route => {
    const { packet } = unseal(route.request().postData()!, key!);
    return lost && packet.type === 'request' && packet.body.kind === 'folders' ? route.abort() : route.fallback();
  });
  await pair(page, code);
  await expect(page.getByText('● online')).toBeVisible();
  await page.getByRole('button', { name: 'New session' }).tap();
  await page.getByRole('button', { name: 'Claude', exact: true }).tap();
  await expect(page.getByText(/Your folders didn’t load/)).toBeVisible();
  await expect(page.getByLabel('Message Claude')).toHaveCount(0);
  await expect(page.getByLabel('Just chat, no folder')).toBeVisible();
  lost = false;
  await page.getByLabel('Load folders again').tap();
  await expect(page.getByText(/Your folders didn’t load/)).toHaveCount(0);
  await page.getByLabel('Work in garden').tap();
  await expect(page.getByLabel('Message Claude')).toBeVisible();
});

test('on an iPad the lists and the chat sit side by side, and turning it keeps the draft', async ({ page }) => {
  test.skip(!elixir, 'Tested with the Elixir bridge.');
  await page.setViewportSize({ width: 1180, height: 820 });
  await open(page);
  await say(page, 'First chat');
  await expect(page.getByText('Reply to First chat')).toBeVisible();
  // The list beside it keeps up by itself.
  const row = page.getByRole('button', { name: /^First chat, Claude, idle/ });
  await expect(row).toBeVisible({ timeout: 10000 });
  const box = page.getByLabel('Message Claude');
  await box.fill('Half a thought');
  await expect(page.getByText('Reply to First chat')).toBeVisible();
  expect((await row.boundingBox())!.x).toBeLessThan(340);
  expect((await box.boundingBox())!.x).toBeGreaterThan(340);
  expect((await box.boundingBox())!.width).toBeGreaterThan(500);
  // Another tab doesn't close the chat.
  await page.getByRole('tab', { name: 'History' }).tap();
  await expect(page.getByText('Reply to First chat')).toBeVisible();
  await page.getByRole('tab', { name: 'Sessions' }).tap();
  for (const [width, height] of [[820, 1180], [400, 1180], [1180, 820]] as const) {
    await page.setViewportSize({ width, height });
    await expect(box).toHaveValue('Half a thought');
  }
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/ipad-chat.png' });
  await page.getByLabel('Back to sessions').tap();
  await expect(page.getByText('Choose a session, or start a new one.')).toBeVisible();
  await row.tap();
  await expect(page.getByText('Reply to First chat')).toBeVisible();
});

test('code and text to copy have copy buttons, and web addresses are links', async ({ page }) => {
  await open(page);
  await say(page, 'this\n\n```sh\nnpm test\n```\n\n```copy\nDear Sam, the roof is done.\n```\n\nSee https://example.com/roof.');
  await expect(page.getByRole('link', { name: 'https://example.com/roof', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Copy: npm test' }).tap();
  await expect(page.getByText('copied ✓')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('npm test');
  await page.getByRole('button', { name: 'Copy: Dear Sam' }).tap();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('Dear Sam, the roof is done.');
});

test('a project excerpt shows its saved location and fills a follow-up with the quoted lines', async ({ page }) => {
  test.skip(!elixir, 'Requires a project session.');
  const code = await startBridge(page, 'Test Mac', true);
  const project = join(homes[homes.length - 1]!, 'garden');
  const quote = '  return total;';
  writeFileSync(join(project, 'calc.ts'), ['function sum() {', quote, '}'].join('\n'));
  await page.goto('/');
  await pair(page, code);
  await page.getByRole('button', { name: 'New session' }).tap();
  await page.getByRole('button', { name: 'Claude', exact: true }).tap();
  await page.getByLabel('Work in garden').tap();
  const block = ['~~~explain', 'calc.ts', 'Return the accumulated total.', '', quote, '~~~'].join('\n');
  // The stand-in agent echoes the prompt as its reply.
  await say(page, 'Sum\n\n' + block);
  await expect(page.getByText('calc.ts:2', { exact: true })).toBeVisible();
  await expect(page.getByText('Return the accumulated total.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Copy code from calc.ts' }).tap();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(quote);
  await page.getByRole('button', { name: 'Ask about these lines' }).tap();
  await expect(page.getByLabel('Message Claude')).toHaveValue('About calc.ts:2 in your reply:\n\n' + quote + '\n\n');
});

test('choose any folder in the home folder, with full access, and the agent works without asking', async ({ page }) => {
  test.skip(!elixir, 'Only the Elixir bridge has project folders.');
  const root = mkdtempSync(join(homedir(), 'tiny-axe-ui-'));
  homes.push(root);
  mkdirSync(join(root, 'orchard', '.git'), { recursive: true });
  const name = root.split('/').at(-1)!;
  await open(page);
  await page.getByLabel('Back to sessions').tap();
  await page.getByRole('button', { name: 'New session' }).tap();
  await page.getByRole('button', { name: 'Claude', exact: true }).tap();
  await expect(page.getByRole('radio', { name: 'full access' })).toBeChecked();
  await page.getByLabel('Choose a folder').tap();
  await expect(page.getByText('Open a folder to work in it.')).toBeVisible();
  await page.getByLabel('Look in ' + name).tap();
  await expect(page.getByText('project ›')).toBeVisible();
  await page.getByLabel('Look in orchard').tap();
  await expect(page.getByText('No folders in here.')).toBeVisible();
  await page.getByLabel(`Work here, in ~/${name}/orchard`).tap();
  await expect(page.getByText(/● claude · orchard/)).toBeVisible();
  await say(page, 'edit the readme');
  await expect(page.getByText('Edited README.md', { exact: true })).toBeVisible({ timeout: 10000 });

  // It is remembered for the next session.
  await page.getByLabel('Back to sessions').tap();
  await page.getByRole('button', { name: 'New session' }).tap();
  await page.getByRole('button', { name: 'Claude', exact: true }).tap();
  await expect(page.getByLabel('Work in orchard, has full access')).toBeVisible();
});

test('the folder Tiny Axe was opened in on the computer is the first choice for a new session', async ({ page }) => {
  test.skip(!elixir, 'Only the Elixir bridge has project folders.');
  const root = mkdtempSync(join(homedir(), 'tiny-axe-ui-'));
  homes.push(root);
  const name = root.split('/').at(-1)!;
  const wire = seal({ type: 'request', time: Date.now(), body: { kind: 'start-folder', path: root } as never }, pairing.split(':')[4]!, randomBytes(24));
  await fetch(`http://127.0.0.1:${pairing.split(':')[3]}/v1/chat`, { method: 'POST', body: wire });
  await open(page);
  await page.getByLabel('Back to sessions').tap();
  await page.getByRole('button', { name: 'New session' }).tap();
  await page.getByRole('button', { name: 'Claude', exact: true }).tap();
  await expect(page.getByLabel('Choose a folder')).toContainText('choose another folder');
  await page.getByLabel(`Work in ${name}, open on the computer`).tap();
  await expect(page.getByText(new RegExp('● claude · ' + name))).toBeVisible();
});

test('when the computer gets a new address, the phone finds it by name and remembers it', async ({ page }) => {
  test.skip(!elixir, 'Only the Elixir bridge gives its network name.');
  const [, , , port, key] = pairing.split(':');
  // The bridge as seen from the phone: first at 10.9.9.9, then only by name and at its new address.
  let gone = false;
  let byName = 0;
  const pass = async (route: import('@playwright/test').Route) => {
    const res = await fetch(`http://127.0.0.1:${port}/v1/chat`, { method: 'POST', body: route.request().postData() ?? '' });
    await route.fulfill({ status: res.status, body: await res.text(), headers: { 'access-control-allow-origin': '*' } });
  };
  // Like a real address nobody has any more, it never answers.
  await page.route(`http://10.9.9.9:${port}/**`, route => gone ? undefined : pass(route));
  await page.route(url => url.hostname.endsWith('.local'), route => { byName++; return pass(route); });

  await page.goto('/');
  await expect(page.getByText('tiny-axe-tui', { exact: true })).toBeVisible({ timeout: 60000 });
  await pair(page, `tinyaxe:1:10.9.9.9:${port}:${key}`);
  await expect(page.getByText('● online')).toBeVisible();
  await page.getByRole('button', { name: 'New session' }).tap();
  await page.getByRole('button', { name: 'Claude', exact: true }).tap();
  await page.getByLabel('Just chat, no folder').tap();
  await say(page, 'Before');
  await expect(page.getByText(/to Before/)).toBeVisible();
  expect(byName).toBe(0);

  gone = true;
  await page.getByLabel('Back to sessions').tap();
  await expect.poll(() => byName, { timeout: 10000 }).toBeGreaterThan(0);
  await expect(page.getByText('● online')).toBeVisible();
  await page.getByRole('tab', { name: /settings/i }).tap();
  await expect(page.getByText(`in use · 127.0.0.1:${port}`)).toBeVisible();
});

test('away from home, the phone works through the relay', async ({ page }) => {
  test.skip(!elixir, 'Only the Elixir bridge has a relay.');
  test.setTimeout(90000);
  // The real relay, as its own program.
  const relayPort = 20000 + Math.floor(Math.random() * 20000);
  const relayUrl = `http://127.0.0.1:${relayPort}`;
  bridges.push(spawn('mix', ['run', '--no-halt'], { cwd: join(process.cwd(), 'relay'), env: { ...process.env, RELAY_PORT: String(relayPort) }, stdio: 'ignore' }));
  await expect.poll(() => fetch(relayUrl + '/health').then(r => r.status, () => 0), { timeout: 30000 }).toBe(200);

  const code = await startElixirBridge('Far Mac', false, relayUrl);
  const [, , , port, key] = code.split(':');
  let home = true;
  let relayed = 0;
  const pass = async (route: import('@playwright/test').Route, url: string) => {
    const res = await fetch(url, { method: 'POST', body: route.request().postData() ?? '' });
    await route.fulfill({ status: res.status, body: await res.text(), headers: { 'access-control-allow-origin': '*' } });
  };
  await page.route(`http://10.9.9.9:${port}/**`, route => home ? pass(route, `http://127.0.0.1:${port}/v1/chat`) : undefined);
  await page.route(url => url.hostname.endsWith('.local'), () => undefined);
  await page.route(relayUrl + '/**', route => { relayed++; return pass(route, route.request().url()); });

  await page.goto('/');
  await expect(page.getByText('tiny-axe-tui', { exact: true })).toBeVisible({ timeout: 60000 });
  await pair(page, `tinyaxe:1:10.9.9.9:${port}:${key}`);
  await expect(page.getByText('● online', { exact: true })).toBeVisible();
  expect(relayed).toBe(0);

  home = false;
  await page.getByRole('button', { name: 'New session' }).tap();
  await page.getByRole('button', { name: 'Claude', exact: true }).tap();
  await page.getByLabel('Just chat, no folder').tap();
  await say(page, 'From far away');
  await expect(page.getByText(/to From far away/)).toBeVisible({ timeout: 20000 });
  expect(relayed).toBeGreaterThan(0);
  await page.getByLabel('Back to sessions').tap();
  await expect(page.getByText('● online · away')).toBeVisible({ timeout: 15000 });
});

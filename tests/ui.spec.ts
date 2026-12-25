import { test, expect, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { createBridge } from '../bridge/server.ts';
import type { Respond } from '../bridge/claude.ts';
import type { CheckProviders } from '../bridge/providers.ts';

async function drag(page: Page, offsets: number[]) {
  const rect = (await page.getByTestId('joystick').boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (const offset of offsets) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + offset, y }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

// A real bridge with fake agents. The page reaches it through a proxy, because the bridge
// refuses any request that carries a browser Origin.
let pairing = '';
let hold: Promise<void> | null = null;
async function startBridge(page: Page, name: string) {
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
  await page.route(`http://127.0.0.1:${port}/**`, async route => {
    const res = await fetch(route.request().url(), { method: 'POST', body: route.request().postData() ?? '' });
    await route.fulfill({ status: res.status, body: await res.text(), headers: { 'access-control-allow-origin': '*' } });
  });
  return `tinyaxe:1:127.0.0.1:${port}:${key}`;
}
test.beforeEach(async ({ page }) => {
  hold = null;
  pairing = await startBridge(page, 'Test Mac');
});
const servers: Server[] = [];
test.afterEach(() => { for (const server of servers.splice(0)) { server.closeAllConnections(); server.close(); } });

async function pair(page: Page, code = pairing) {
  await page.evaluate(value => navigator.clipboard.writeText(value), code);
  await page.getByRole('button', { name: 'Paste pairing code' }).tap();
}

const sample = process.env.TINY_AXE_TEST_WAV;
test.use({
  permissions: ['microphone', 'clipboard-read', 'clipboard-write'],
  launchOptions: { args: [
    '--use-fake-device-for-media-stream',
    ...(sample ? ['--use-file-for-fake-audio-capture=' + sample] : []),
  ] },
});

async function open(page: Page) {
  await page.goto('/');
  await expect(page.getByText('npm run bridge')).toBeVisible({ timeout: 60000 });
  await expect(page.getByText(/demo/i)).toHaveCount(0);
  await expect(page.locator('input, textarea, [contenteditable=true]')).toHaveCount(0);
  await pair(page);
  await expect(page.getByText('no sessions yet')).toBeVisible();
  await expect(page.getByText('● online')).toBeVisible();
  await expect(page.getByText('▸ Test Mac')).toBeVisible();
  await page.getByRole('button', { name: 'New session' }).tap();
  await page.getByRole('button', { name: 'Claude', exact: true }).tap();
  await expect(page.getByText('what’s on your mind?')).toBeVisible();
}

async function record(page: Page, duration = 400) {
  await page.getByLabel('Talk', { exact: true }).tap();
  const stop = page.getByLabel('Stop', { exact: true });
  await expect(stop).toBeVisible();
  await expect(page.getByText(/s left.*tap stop/)).toBeVisible();
  await expect(page.getByLabel('Send', { exact: true })).toBeDisabled();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await page.waitForTimeout(duration);
  await stop.tap();
}

// Exercise the real recorder, replacing only the model for short, repeatable takes.
async function fakeVoice(page: Page) {
  await page.route('**/voice/transcribe.js', route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      window.addEventListener('message', event => {
        const { id, data, type } = event.data;
        if (type === 'audio' && data.length > 80) {
          window.parent.postMessage({ type: 'text', id, text: 'Take ' + id + '.' }, location.origin);
        }
      });
      window.parent.postMessage({ type: 'ready' }, location.origin);
    `,
  }));
}

test.describe('voice controls', () => {
  test.beforeEach(async ({ page }) => {
    await fakeVoice(page);
    await open(page);
  });

  test('review, append, undo and explicitly send a draft without an editor', async ({ page }) => {
    const draft = page.getByTestId('draft');
    const send = page.getByLabel('Send', { exact: true });
    const undo = page.getByLabel('Undo', { exact: true });
    await expect(send).toBeDisabled();
    await expect(undo).toBeDisabled();
    await record(page);
    await expect(draft).toHaveText('Take 1.');
    await draft.tap();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await record(page);
    await expect(draft).toHaveText('Take 1. Take 2.');
    await undo.tap();
    await expect(draft).toHaveText('Take 1.');
    await send.tap();
    await expect(page.getByText('Reply to Take 1.')).toBeVisible();
    await expect(undo).toBeDisabled();
    await record(page);
    await expect(draft).toHaveText('Take 3.');
    await send.tap();
    await expect(page.getByText('Reply to Take 3.')).toBeVisible();
    await page.getByLabel('Back to sessions').tap();
    await expect(page.getByText('idle · 1')).toBeVisible();
    const card = page.getByRole('button', { name: /^Take 1\., Claude, idle/ });
    await expect(card).toContainText('2 msgs');
    await card.tap();
    await expect(page.getByText('Reply to Take 1.')).toBeVisible();
    await expect(page.getByText('Reply to Take 3.')).toBeVisible();
  });

  test('a flick selects, a return cancels and only a second tap confirms', async ({ page }) => {
    const draft = page.getByTestId('draft');
    await record(page);
    await expect(draft).toHaveText('Take 1.');
    await drag(page, [14, 40, 2]);
    await expect(page.getByText('Talk', { exact: true })).toBeVisible();
    await drag(page, [-14, -36, -49]);
    await expect(page.getByText('Confirm undo')).toBeVisible();
    await expect(draft).toHaveText('Take 1.');
    await page.getByTestId('joystick').tap();
    await expect(page.getByLabel('Send', { exact: true })).toBeDisabled();
    await record(page);
    await expect(draft).toHaveText('Take 2.');
    await drag(page, [12, 24, 48]);
    await expect(page.getByText('Confirm send')).toBeVisible();
    await expect(draft).toHaveText('Take 2.');
    await page.getByTestId('joystick').tap();
    await expect(page.getByText('Reply to Take 2.')).toBeVisible();
  });

  test('an agent keeps working after you leave, then shows as done until viewed', async ({ page }) => {
    let release!: () => void;
    hold = new Promise(resolve => { release = resolve; });
    await record(page);
    await page.getByLabel('Send', { exact: true }).tap();
    await expect(page.getByText('claude is working…')).toBeVisible();
    await expect(page.getByLabel('Stop agent')).toBeVisible();
    await page.getByLabel('Back to sessions').tap();
    await expect(page.getByText('working · 1')).toBeVisible();
    release();
    await expect(page.getByText('done · 1')).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: /^Take 1\., Claude, done/ }).tap();
    await expect(page.getByText('Reply to Take 1.')).toBeVisible();
    await page.getByLabel('Back to sessions').tap();
    await expect(page.getByText('idle · 1')).toBeVisible();
  });

  test('stop ends a running agent', async ({ page }) => {
    hold = new Promise(() => undefined);
    await record(page);
    await page.getByLabel('Send', { exact: true }).tap();
    await page.getByLabel('Stop agent').tap();
    await expect(page.getByLabel('Stop agent')).toHaveCount(0);
    await expect(page.getByLabel('Talk', { exact: true })).toBeVisible();
  });

  test('a failed transcription keeps earlier speech and the next take can retry', async ({ page }) => {
    const draft = page.getByTestId('draft');
    await record(page);
    await expect(draft).toHaveText('Take 1.');
    await page.getByLabel('Talk', { exact: true }).tap();
    await expect(page.getByLabel('Stop', { exact: true })).toBeVisible();
    await page.frameLocator('iframe').locator('html').evaluate(() => {
      window.parent.postMessage({ type: 'failed' }, location.origin);
    });
    await expect(page.getByText(/Couldn’t load speech/)).toBeVisible();
    await expect(draft).toHaveText('Take 1.');
    await expect(page.getByLabel('Talk', { exact: true })).toBeVisible();
    await record(page);
    await expect(draft).toHaveText('Take 1. Take 3.');
  });

  test('denied microphone permission preserves the draft and leaves Talk available', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await record(page);
    await expect(page.getByTestId('draft')).toHaveText('Take 1.');
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Denied', 'NotAllowedError'));
    });
    await page.getByTestId('joystick').tap();
    await expect(page.getByText(/microphone access/i)).toBeVisible();
    await expect(page.getByTestId('draft')).toHaveText('Take 1.');
    await expect(page.getByLabel('Talk', { exact: true })).toBeVisible();
    await page.getByLabel('Clear draft').tap();
    await expect(page.getByLabel('Undo', { exact: true })).toBeDisabled();
    await page.getByLabel('Back to sessions').tap();
    await page.getByLabel('Settings', { exact: true }).tap();
    await expect(page.getByText('computers', { exact: true })).toBeVisible();
    await expect(page.getByText(/in use · 127\.0\.0\.1:/)).toBeVisible();
    await expect(page.getByText('Signed in with ChatGPT')).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await page.getByLabel('Sessions', { exact: true }).tap();
    await page.getByRole('button', { name: 'New session' }).tap();
    await page.getByRole('button', { name: 'Codex', exact: true }).tap();
    await expect(page.getByText('Tap the mic to talk to Codex.', { exact: false })).toBeVisible();
    await expect(page.getByText('slide to select', { exact: false })).toBeInViewport();
  });
});

test('signs in to a second computer once and switches between them', async ({ page }) => {
  await fakeVoice(page);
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

if (sample) {
  test('local Whisper turns the microphone sample into an unsent draft', async ({ page }) => {
    test.setTimeout(150000);
    await open(page);
    await record(page, 10500);
    await expect(page.getByTestId('draft')).toContainText(/country/i, { timeout: 100000 });
    await expect(page.getByLabel('Send', { exact: true })).toBeEnabled();
    await expect(page.getByText(/Reply to/)).toHaveCount(0);
  });
}

import { test, expect, type Page } from '@playwright/test';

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


const sample = process.env.TINY_AXE_TEST_WAV;
test.use({
  permissions: ['microphone'],
  launchOptions: { args: [
    '--use-fake-device-for-media-stream',
    ...(sample ? ['--use-file-for-fake-audio-capture=' + sample] : []),
  ] },
});

async function open(page: Page) {
  await page.goto('/');
  await expect(page.getByText('No sessions yet')).toBeVisible({ timeout: 60000 });
  await expect(page.locator('input, textarea, [contenteditable=true]')).toHaveCount(0);
  await page.getByRole('button', { name: 'New session' }).tap();
  await page.getByRole('button', { name: 'Claude', exact: true }).tap();
  await expect(page.getByText('What’s on your mind?')).toBeVisible();
}

async function record(page: Page, duration = 400) {
  await page.getByLabel('Talk', { exact: true }).tap();
  const stop = page.getByLabel('Stop', { exact: true });
  await expect(stop).toBeVisible();
  await expect(page.getByText(/s left.*Tap Stop/)).toBeVisible();
  await expect(page.getByLabel('Send', { exact: true })).toBeDisabled();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await page.waitForTimeout(duration);
  await stop.tap();
}

test.describe('voice controls', () => {
  test.beforeEach(async ({ page }) => {
    // Exercise the real recorder, replacing only the model for short, repeatable takes.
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
    await expect(page.getByText(/I got your message/)).toBeVisible();
    await expect(undo).toBeDisabled();
    await record(page);
    await expect(draft).toHaveText('Take 3.');
    await send.tap();
    await expect(page.getByText(/Message 2 received locally/)).toBeVisible();
    await page.getByLabel('Back to sessions').tap();
    const card = page.getByRole('button', { name: /^Take 1\., Claude/ });
    await expect(card).toContainText('2 messages');
    await card.tap();
    await expect(page.getByText(/I got your message/)).toBeVisible();
    await expect(page.getByText(/Message 2 received locally/)).toBeVisible();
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
    await expect(page.getByText(/I got your message/)).toBeVisible();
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
    await expect(page.getByText('Pair a builder', { exact: true })).toBeVisible();
    await expect(page.getByText('Pair a builder to see its agents.', { exact: false })).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await page.getByLabel('Sessions', { exact: true }).tap();
    await page.getByRole('button', { name: 'New session' }).tap();
    await page.getByRole('button', { name: 'Codex', exact: true }).tap();
    await expect(page.getByText('Tap the mic to talk to Codex.', { exact: false })).toBeVisible();
    await expect(page.getByText('Slide to select', { exact: false })).toBeInViewport();
  });
});

if (sample) {
  test('local Whisper turns the microphone sample into an unsent draft', async ({ page }) => {
    test.setTimeout(150000);
    await open(page);
    await record(page, 10500);
    await expect(page.getByTestId('draft')).toContainText(/country/i, { timeout: 100000 });
    await expect(page.getByLabel('Send', { exact: true })).toBeEnabled();
    await expect(page.getByText(/I got your message/)).toHaveCount(0);
  });
}

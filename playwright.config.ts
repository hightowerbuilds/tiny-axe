import { defineConfig } from '@playwright/test';

const baseURL = process.env.TINY_AXE_PREVIEW || 'http://127.0.0.1:8092';
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  timeout: 70000,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  // Each test starts its own bridge on its own port, so they can run side by side.
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  use: {
    channel: process.env.CI ? undefined : 'chrome',
    viewport: { width: 390, height: 844 },
    baseURL,
    hasTouch: true,
    isMobile: true,
    screenshot: 'only-on-failure',
  },
  webServer: process.env.TINY_AXE_PREVIEW ? undefined : {
    command: 'npx expo start --go --localhost --port 8092',
    env: { EXPO_OFFLINE: '1' },
    url: baseURL,
    reuseExistingServer: false,
  },
});

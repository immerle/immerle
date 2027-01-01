import { defineConfig } from '@playwright/test';

/**
 * Optional end-to-end tests, run on demand with `npm run e2e` (never in CI nor
 * by `npm test`). global-setup.ts builds and starts a throwaway server with the
 * current web build (`npm run export:web` first).
 */
export default defineConfig({
  testDir: '.',
  globalSetup: './global-setup.ts',
  // One server, one account: the projects run one after the other.
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    browserName: 'chromium',
    // The QR screen refuses loopback addresses by design, so the browser
    // reaches the test server under a name mapped to this machine.
    launchOptions: { args: ['--host-resolver-rules=MAP immerle.test 127.0.0.1'] },
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    {
      name: 'phone',
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
      },
    },
  ],
});

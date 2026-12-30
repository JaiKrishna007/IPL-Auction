import { defineConfig, devices } from '@playwright/test';

const remoteBaseURL = process.env.PLAYWRIGHT_BASE_URL?.trim();
const baseURL = remoteBaseURL || 'http://localhost:3001';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  ...(remoteBaseURL
    ? {}
    : {
        webServer: {
          command: 'node dist-server/server/index.js',
          url: 'http://localhost:3001',
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
        },
      }),
});

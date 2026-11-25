import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:3105';

// All network testing happens against a freshly built, loopback-only app.
// The CI job does not have production database, payment or telecom credentials.
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.mjs',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  fullyParallel: false,
  reporter: process.env.CI
    ? [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]]
    : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 10_000,
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'android-chromium', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'bash ops/start-browser-uat.sh',
    url: baseURL + '/api/health',
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NODE_ENV: 'production',
      NEXT_PUBLIC_DEMO_MODE: 'true',
      PORT: '3105',
      HOSTNAME: '127.0.0.1',
    },
  },
  outputDir: 'test-results/browser',
});

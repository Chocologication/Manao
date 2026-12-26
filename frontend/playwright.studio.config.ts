import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e', testMatch: /assistant-studio\.spec\.ts/,
  fullyParallel: false, workers: 1, retries: 0, timeout: 60000,
  expect: { timeout: 15000 }, reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4193', ...devices['Desktop Chrome'], viewport: { width: 1440, height: 980 }, contextOptions: { reducedMotion: 'reduce' }, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: { command: 'pnpm dev:mock --host 127.0.0.1 --port 4193 --strictPort', url: 'http://127.0.0.1:4193', reuseExistingServer: false, timeout: 90000, env: { VITE_ENABLE_AI: 'true' } },
});

import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4195';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: /team-management\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results/team-management-mock',
  timeout: 120_000,
  expect: { timeout: 12_000 },
  use: {
    baseURL,
    viewport: { width: 1440, height: 980 },
    contextOptions: { reducedMotion: 'reduce' },
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'team-management-mock-chromium', use: devices['Desktop Chrome'] }],
  webServer: {
    command: 'pnpm exec vite --host 127.0.0.1 --port 4195 --strictPort',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 90_000,
    env: { VITE_ENABLE_MOCK_API: 'false', VITE_ENABLE_AI: 'true' },
  },
});

import { defineConfig, devices } from '@playwright/test';
import studio from './playwright.studio.config';
import team from './playwright.team-management.config';

const useTeam = process.env.MANAO_EDGE_SUITE === 'team';
const useWeb = process.env.MANAO_EDGE_SUITE === 'web';
const webBase = {
  testDir: './tests/e2e',
  testMatch: /visual-workbench\.spec\.ts$/,
  outputDir: 'test-results/visual-workbench-edge',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60000,
  expect: { timeout: 12000 },
  reporter: 'list' as const,
  use: {
    baseURL: 'http://127.0.0.1:4194',
    contextOptions: { reducedMotion: 'reduce' as const },
    trace: 'retain-on-failure' as const,
  },
  webServer: {
    command: 'pnpm dev:mock --host 127.0.0.1 --port 4194 --strictPort',
    url: 'http://127.0.0.1:4194',
    reuseExistingServer: false,
    timeout: 90000,
    env: { VITE_ENABLE_AI: 'true', VITE_MANAO_WEB_DEMO: 'true' },
  },
};
const base = useWeb ? webBase : useTeam ? team : studio;
export default defineConfig({
  ...base,
  use: { ...base.use, ...devices['Desktop Edge'], viewport: { width: 1440, height: 980 }, channel: 'msedge' },
  // Keep the existing team fixture's project guard while running the installed Edge browser.
  projects: [{ name: useTeam ? 'team-management-mock-chromium' : useWeb ? 'visual-workbench-edge' : 'studio-edge', use: { channel: 'msedge' } }],
});

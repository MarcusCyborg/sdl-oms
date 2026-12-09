import { defineConfig } from '@playwright/test';
import { testDbTarget, testWebUrl } from './scripts/test-db-target.mjs';

testDbTarget();
const baseURL = testWebUrl();

export default defineConfig({
  testDir: './tests',
  testMatch: 'm5.spec.ts',
  workers: 1,
  reporter: 'list',
  use: { baseURL, channel: 'msedge', trace: 'retain-on-failure' },
  // Never send test writes to a listener supplied by the caller.
  webServer: { command: 'node scripts/test-web.mjs', url: baseURL, reuseExistingServer: false },
  projects: [{ name: 'm5-managed-edge', use: { viewport: { width: 1440, height: 900 } } }],
});

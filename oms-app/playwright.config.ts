import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';
import { testWebUrl } from './scripts/test-db-target.mjs';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const managed = process.env.OMS_TEST_DB_IDENTITY !== undefined;
const baseURL = managed ? testWebUrl() : process.env.OMS_TEST_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: './tests',
  testMatch: 'v0.spec.ts',
  workers: 1,
  reporter: 'list',
  use: { baseURL, channel: 'msedge', trace: 'retain-on-failure' },
  ...(managed && { webServer: { command: 'node scripts/test-web.mjs', url: baseURL, reuseExistingServer: false } }),
  projects: [
    { name: 'edge-desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'edge-narrow', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});

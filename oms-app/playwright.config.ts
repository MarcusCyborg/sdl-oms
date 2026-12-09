import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');

export default defineConfig({
  testDir: './tests',
  workers: 1,
  reporter: 'list',
  use: { baseURL: process.env.OMS_TEST_URL ?? 'http://localhost:3000', channel: 'msedge', trace: 'retain-on-failure' },
  projects: [
    { name: 'edge-desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'edge-narrow', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});

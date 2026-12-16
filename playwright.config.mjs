import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: 'desktop.spec.mjs',
  timeout: process.platform === 'win32' ? 90_000 : 30_000,
  workers: 1,
  reporter: 'list',
});

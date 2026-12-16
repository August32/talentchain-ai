import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:29319';
export default defineConfig({
  testDir: '.',
  testMatch: ['tests/**/*.spec.mjs', 'e2e/**/*.spec.ts'],
  outputDir: '../.standard-local/browser',
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL,
    channel: 'msedge',
    launchOptions: { args: ['--start-maximized'] },
    viewport: { width: 1920, height: 1080 },
    screen: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'pnpm build && pnpm exec vite preview --host 127.0.0.1 --port 29319 --strictPort',
    timeout: 120000,
    url: baseURL,
    reuseExistingServer: false,
  },
});

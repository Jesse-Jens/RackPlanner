import { defineConfig, devices } from '@playwright/test';

const API_PORT = '3100';
const WEB_PORT = '5174';
const DATA_DIR = `${import.meta.dirname}/.e2e-data`;
const env = { PORT: API_PORT, CUSTOMER_PORT: '3101', WEB_PORT, DATA_DIR, NODE_ENV: 'development' };

// Set CHROMIUM_PATH to use a browser that is already installed instead of Playwright's own download.
const executablePath = process.env.CHROMIUM_PATH;

// Without a graphics card the processor draws the 3D view, and the computers of GitHub are slow at that.
const patience = process.env.CI ? 3 : 1;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  timeout: 60_000 * patience,
  expect: { timeout: 15_000 * patience },
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    viewport: { width: 1600, height: 960 },
    // Shorter than a test, so a missing button is reported as that and not as a slow test.
    actionTimeout: 15_000 * patience,
    launchOptions: {
      ...(executablePath && { executablePath }),
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
  },
  webServer: [
    {
      // A database of its own, made again for every run.
      command: `node -e "fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true })" && node ../server/src/seed.ts && node ../server/src/main.ts`,
      url: `http://127.0.0.1:${API_PORT}/healthz`,
      env,
    },
    { command: 'pnpm exec vite', url: `http://127.0.0.1:${WEB_PORT}`, env },
  ],
});

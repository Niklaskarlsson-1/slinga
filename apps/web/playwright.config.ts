import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end-tester. Kräver att Docker-tjänsterna kör och att databasen är
 * migrerad och seedad (`npm run setup` i roten). Playwright startar själv
 * webbappen och en jobb-worker (för optimeringen) om de inte redan kör.
 */
const PORT = 3200;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  // En nystartad dev-server kompilerar varje sida första gången den besöks.
  expect: { timeout: 15_000 },
  timeout: 90_000,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'sv-SE',
    timezoneId: 'Europe/Stockholm',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: process.env.CI ? `npm run start -- --port ${PORT}` : `npm run dev -- --port ${PORT}`,
      url: `http://localhost:${PORT}/logga-in`,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
    {
      command: 'npm run jobs -w @slinga/worker',
      cwd: '../..',
      url: 'http://localhost:3299',
      env: { HEALTH_PORT: '3299' },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});

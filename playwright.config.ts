import { defineConfig } from '@playwright/test';

// TRUST_PROXY lets each test account come from an address of its own (the sign-up limit is 10 an hour per address).
// Runs against the production build on a throwaway database.
// If Playwright's own browser isn't installed, point CHROME_PATH at any Chromium/Chrome binary.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:4173',
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 860 } } },
    { name: 'mobile', use: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } },
  ],
  webServer: {
    command: 'rm -f e2e.db* && npm run build && NODE_ENV=production TRUST_PROXY=1 PORT=4173 DATABASE_URL=file:e2e.db node server/node.ts',
    url: 'http://localhost:4173/api/meta',
    timeout: 180_000,
    reuseExistingServer: false,
  },
});

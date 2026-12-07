import { defineConfig } from '@playwright/test';

// Never let a harness-provided ELECTRON_RUN_AS_NODE leak into Electron: it turns
// the app into a headless Node process and the window never appears.
delete process.env.ELECTRON_RUN_AS_NODE;

export default defineConfig({
  testDir: './tests/e2e',
  testIgnore: ['**/full-journey.spec.ts', '**/full-journey-cypress.spec.ts'],
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: 'html',
  use: {
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'electron',
      use: { 
        // Electron-specific configuration
      },
    },
  ],
});

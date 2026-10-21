import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  use: {
    baseURL: 'http://localhost:3003',
    headless: true,
    launchOptions: {
      executablePath: 'C:\\Users\\heman_naocpgi\\AppData\\Local\\ms-playwright\\chromium-1234\\chrome-win64\\chrome.exe',
    },
  },
  timeout: 30000,
})

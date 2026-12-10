import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './test',
  testMatch: '*.spec.ts',
  workers: 2,
  timeout: 30_000,
  reporter: [['list'], ['json', { outputFile: 'evidence/browser.json' }]],
  use: {
    browserName: 'chromium',
    launchOptions: process.env.POC_CHROMIUM ? { executablePath: process.env.POC_CHROMIUM } : undefined,
    trace: 'retain-on-failure',
  },
})

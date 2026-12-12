import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/config/xvfb-guard.ts',
  outputDir: 'out/test-results',
  ...(process.env.CI ? {} : { workers: 1 }),
})

import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'out/test-results',
  ...(process.env.CI ? {} : { workers: 1 }),
})

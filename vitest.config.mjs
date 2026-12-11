import { configDefaults, defineConfig } from 'vitest/config'
import process from 'node:process'

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, 'tests/e2e/**'],
    ...(process.env.CI ? {} : { maxWorkers: 4 }),
  },
})

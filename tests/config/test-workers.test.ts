import { describe, expect, it } from 'vitest'
import process from 'node:process'
import playwrightConfig from '../../playwright.config'
import vitestConfig from '../../vitest.config.mjs'

describe('local test worker limits', () => {
  it('limits Vitest and Playwright workers outside CI', () => {
    expect(vitestConfig.test?.maxWorkers).toBe(process.env.CI ? undefined : 4)
    expect(playwrightConfig.workers).toBe(process.env.CI ? undefined : 1)
  })
})

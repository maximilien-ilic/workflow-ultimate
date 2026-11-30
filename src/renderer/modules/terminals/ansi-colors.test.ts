import { describe, expect, it } from 'vitest'
import { builtInThemes, WCAG_AA_NORMAL_TEXT_CONTRAST } from '../../../shared/theme-settings'
import { contrast } from '../shell/theme'
import { ansiColors } from './ansi-colors'

const [day] = builtInThemes

describe('ansiColors', () => {
  it.each(['#757575', '#767676'])('garde 16 couleurs distinctes et lisibles sur %s', (panel) => {
    const palette = Object.values(ansiColors({ ...day.colors, panel }))
    expect.soft(new Set(palette).size).toBe(16)
    for (const color of palette) {
      expect.soft(contrast(color, panel), color).toBeGreaterThanOrEqual(WCAG_AA_NORMAL_TEXT_CONTRAST)
    }
  })
})

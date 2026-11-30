import { describe, expect, it } from 'vitest'
import { minTerminalOpacity } from '../../../shared/appearance-settings'
import { builtInThemes, WCAG_AA_NORMAL_TEXT_CONTRAST } from '../../../shared/theme-settings'
import { black, mix, white } from '../shell/surface-contrast'
import { contrast } from '../shell/theme'
import { ansiColors } from './ansi-colors'

const [day] = builtInThemes

describe('ansiColors', () => {
  it.each(builtInThemes)('garde une palette lisible au minimum d’opacité en thème $name', ({ colors }) => {
    const palette = Object.values(ansiColors(colors, minTerminalOpacity))
    expect(new Set(palette).size).toBe(16)
    for (const base of [black, white]) {
      const surface = mix(colors.panel, base, 1 - minTerminalOpacity / 100)
      for (const color of palette) {
        expect(contrast(color, surface), `${color} sur ${surface}`).toBeGreaterThanOrEqual(WCAG_AA_NORMAL_TEXT_CONTRAST)
      }
    }
  })

  it.each(['#757575', '#767676'])('garde 16 couleurs distinctes et lisibles sur %s', (panel) => {
    const palette = Object.values(ansiColors({ ...day.colors, panel }))
    expect.soft(new Set(palette).size).toBe(16)
    expect(new Set(Object.values(ansiColors({ ...day.colors, panel }, minTerminalOpacity))).size).toBe(16)
    for (const color of palette) {
      expect.soft(contrast(color, panel), color).toBeGreaterThanOrEqual(WCAG_AA_NORMAL_TEXT_CONTRAST)
    }
  })
})

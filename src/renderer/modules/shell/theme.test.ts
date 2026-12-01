import { describe, expect, it } from 'vitest'
import { themeSettingsSchema } from '../../../shared/theme-settings'
import { builtInThemes, hasLowContrast, parseTheme } from './theme'

describe('thèmes Lac Rouge', () => {
  it('fournit cinq thèmes dont le texte respecte le seuil AA', () => {
    expect(builtInThemes.map(({ name }) => name)).toEqual([
      'Lac Rouge, jour', 'Lac Rouge, nuit', 'Ville de nuit', 'Sel', 'Crépuscule',
    ])
    for (const { colors } of builtInThemes) expect(hasLowContrast(colors)).toBe(false)
  })

  it('accepte un thème peu contrasté et le signale', () => {
    const { name, scheme, colors } = builtInThemes[0]
    const custom = { name, scheme, colors: { ...colors, fg: colors.panel } }
    expect(parseTheme(JSON.stringify(custom))).toEqual(custom)
    expect(hasLowContrast(custom.colors)).toBe(true)
  })

  it('refuse un JSON incomplet et des valeurs CSS autres que des couleurs hexadécimales', () => {
    const { name, scheme, colors } = builtInThemes[0]
    expect(() => parseTheme('{')).toThrow('JSON invalide')
    expect(() => parseTheme(JSON.stringify({ name, scheme }))).toThrow('Thème invalide')
    expect(() => parseTheme(JSON.stringify({ name, scheme, colors: { ...colors, panel: 'url(/image)' } })))
      .toThrow('Thème invalide')
  })

  it('refuse une sélection inconnue et les identifiants en double', () => {
    const custom = { ...builtInThemes[0], id: 'personnel' }
    expect(themeSettingsSchema.safeParse({ active: 'inconnu', custom: [custom] }).success).toBe(false)
    expect(themeSettingsSchema.safeParse({ active: custom.id, custom: [custom, custom] }).success).toBe(false)
  })
})

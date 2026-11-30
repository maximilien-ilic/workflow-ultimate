import {
  builtInThemes, themeSchema, WCAG_AA_NORMAL_TEXT_CONTRAST, type AppTheme, type ColorToken, type ThemeColors, type ThemeDocument, type ThemeSettings,
} from '../../../shared/theme-settings'

export { builtInThemes, colorTokens, defaultThemeId, maxCustomThemes } from '../../../shared/theme-settings'
export type { ThemeColors, ThemeDocument, ThemeSettings } from '../../../shared/theme-settings'

export const colorLabels = {
  'sky-top': 'Haut du ciel',
  'sky-low': 'Horizon',
  ridge: 'Montagnes',
  salt: 'Sel',
  lake: 'Lac',
  'lake-deep': 'Fond du lac',
  tree: 'Arbres',
  panel: 'Fond',
  raised: 'Surface surélevée',
  line: 'Bordures',
  fg: 'Texte',
  muted: 'Texte discret',
  accent: 'Accent',
  'accent-fg': 'Texte sur accent',
  blue: 'Liens',
  warn: 'Attente',
  ok: 'Réussite',
  error: 'Erreur',
  add: 'Ajout',
  del: 'Retrait',
} satisfies Record<ColorToken, string>

export function activeTheme({ active, custom }: ThemeSettings): AppTheme {
  return [...builtInThemes, ...custom].find(({ id }) => id === active) ?? builtInThemes[0]
}

export function parseTheme(json: string): ThemeDocument {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    throw new Error('JSON invalide : vérifiez la syntaxe du fichier.')
  }
  const result = themeSchema.safeParse(value)
  if (!result.success) throw new Error('Thème invalide : le fichier doit fournir un nom, un mode et chaque token de couleur au format #RRGGBB.')
  return result.data
}

function luminance(color: string): number {
  const linear = (offset: number) => {
    const srgb = Number.parseInt(color.slice(offset, offset + 2), 16) / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5)
}

export function contrast(first: string, second: string): number {
  const a = luminance(first)
  const b = luminance(second)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

export function hasLowContrast(colors: ThemeColors): boolean {
  const text = ['fg', 'muted', 'warn', 'ok', 'error', 'blue', 'accent'] as const
  const surfaces = ['panel', 'raised', 'add', 'del'] as const
  return contrast(colors.accent, colors['accent-fg']) < WCAG_AA_NORMAL_TEXT_CONTRAST ||
    surfaces.some((surface) => text.some((token) => contrast(colors[surface], colors[token]) < WCAG_AA_NORMAL_TEXT_CONTRAST))
}

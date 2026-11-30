import {
  themeIds, themeSchema, type AppTheme, type ColorToken, type ThemeColors, type ThemeDocument, type ThemeSettings,
} from '../../../shared/theme-settings'

export { colorTokens, maxCustomThemes } from '../../../shared/theme-settings'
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

const day: AppTheme = {
  id: themeIds.day, name: 'Lac Rouge, jour', scheme: 'light',
  colors: {
    'sky-top': '#3f9fc4', 'sky-low': '#d3eef6', ridge: '#8fb9cf', salt: '#f3eeee',
    lake: '#e43255', 'lake-deep': '#b3142f', tree: '#9d1f38', panel: '#fffafb',
    raised: '#fbe9ed', line: '#e3bcc6', fg: '#331820', muted: '#75505b',
    accent: '#c11e42', 'accent-fg': '#ffffff', blue: '#17658a', warn: '#875300',
    ok: '#146b4f', error: '#6a2fa8', add: '#d9f1e6', del: '#fbdbe2',
  },
}
const night: AppTheme = {
  id: themeIds.night, name: 'Lac Rouge, nuit', scheme: 'dark',
  colors: {
    'sky-top': '#0b1830', 'sky-low': '#3a3f6b', ridge: '#232b4d', salt: '#5b4754',
    lake: '#c2183f', 'lake-deep': '#4a0a1e', tree: '#f0476b', panel: '#190e17',
    raised: '#2d1825', line: '#5a2b3d', fg: '#fdeef1', muted: '#cfa4b0',
    accent: '#ff6284', 'accent-fg': '#2a0611', blue: '#84d3f6', warn: '#f4c163',
    ok: '#7edcb4', error: '#cba4ff', add: '#143528', del: '#4a1526',
  },
}
const city: AppTheme = {
  id: themeIds.city, name: 'Ville de nuit', scheme: 'dark',
  colors: {
    'sky-top': '#050a1f', 'sky-low': '#14246b', ridge: '#0d1740', salt: '#263160',
    lake: '#2a3fd0', 'lake-deep': '#0a1038', tree: '#7b6cf6', panel: '#090d20',
    raised: '#141b3a', line: '#2b376f', fg: '#e9edff', muted: '#a3aede',
    accent: '#8ea2ff', 'accent-fg': '#0a1030', blue: '#79d0ff', warn: '#f0c36a',
    ok: '#7bdcb5', error: '#dfa4ff', add: '#12352f', del: '#45193a',
  },
}

export const builtInThemes = [day, night, city] as const
export const defaultThemeId = day.id

export function activeTheme({ active, custom }: ThemeSettings): AppTheme {
  return [...builtInThemes, ...custom].find(({ id }) => id === active) ?? day
}

export function parseTheme(json: string): ThemeDocument {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    throw new Error('JSON invalide : vérifiez la syntaxe du fichier.')
  }
  const result = themeSchema.safeParse(value)
  if (!result.success) throw new Error('Thème invalide : un nom, un mode et toutes les couleurs #RRGGBB sont requis.')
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

export const textContrast = 4.5

export function hasLowContrast(colors: ThemeColors): boolean {
  const text = ['fg', 'muted', 'warn', 'ok', 'error', 'blue', 'accent'] as const
  const surfaces = ['panel', 'raised', 'add', 'del'] as const
  return contrast(colors.accent, colors['accent-fg']) < textContrast ||
    surfaces.some((surface) => text.some((token) => contrast(colors[surface], colors[token]) < textContrast))
}

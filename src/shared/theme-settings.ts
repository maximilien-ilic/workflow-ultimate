import { z } from 'zod'

export const themeIds = {
  day: 'lac-rouge-jour',
  night: 'lac-rouge-nuit',
  city: 'ville-de-nuit',
} as const

export const colorTokens = [
  'sky-top', 'sky-low', 'ridge', 'salt', 'lake', 'lake-deep', 'tree',
  'panel', 'raised', 'line', 'fg', 'muted', 'accent', 'accent-fg',
  'blue', 'warn', 'ok', 'error', 'add', 'del',
] as const

export type ColorToken = (typeof colorTokens)[number]

export const themeSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  scheme: z.enum(['light', 'dark']),
  colors: z.record(z.enum(colorTokens), z.string().regex(/^#[\da-f]{6}$/i)),
})

export type ThemeDocument = z.infer<typeof themeSchema>
export type ThemeColors = ThemeDocument['colors']
export type AppTheme = ThemeDocument & { id: string }

const customThemeSchema = themeSchema.extend({ id: z.string().regex(/^[a-z0-9-]{1,80}$/) })
export const maxCustomThemes = 100
export const themeSettingsSchema = z.strictObject({
  active: z.string().max(80),
  custom: z.array(customThemeSchema).max(maxCustomThemes),
}).refine(({ active, custom }) => {
  const ids = [...Object.values(themeIds), ...custom.map(({ id }) => id)]
  return new Set(ids).size === ids.length && ids.includes(active)
}, 'Sélection ou identifiants de thèmes invalides')
export type ThemeSettings = z.infer<typeof themeSettingsSchema>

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

export const WCAG_AA_NORMAL_TEXT_CONTRAST = 4.5

const storedThemeSchema = z.object({
  active: z.string().optional().catch(undefined),
  custom: z.array(z.unknown()).catch([]),
})
const storedCustomThemeSchema = customThemeSchema.extend({
  colors: z.record(z.string(), z.unknown()),
}).strip()

function recoverTheme(value: unknown): AppTheme | undefined {
  const parsed = storedCustomThemeSchema.safeParse(value)
  if (!parsed.success) return
  const { colors, scheme, ...metadata } = parsed.data
  const defaults = scheme === 'light' ? day.colors : night.colors
  const knownColors = Object.fromEntries(colorTokens.map((token) => [
    token, Object.hasOwn(colors, token) ? colors[token] : defaults[token],
  ]))
  const repaired = customThemeSchema.safeParse({ ...metadata, scheme, colors: knownColors })
  return repaired.success ? repaired.data : undefined
}

export function decodeStoredTheme(value: unknown): ThemeSettings | undefined {
  const parsed = storedThemeSchema.safeParse(value)
  if (!parsed.success) return
  const ids = new Set<string>(Object.values(themeIds))
  const custom: AppTheme[] = []
  for (const value of parsed.data.custom) {
    if (custom.length >= maxCustomThemes) break
    const theme = recoverTheme(value)
    if (!theme || ids.has(theme.id)) continue
    ids.add(theme.id)
    custom.push(theme)
  }
  const { active } = parsed.data
  return { active: active && ids.has(active) ? active : defaultThemeId, custom }
}

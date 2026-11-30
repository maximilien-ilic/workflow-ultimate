import { z } from 'zod'

export const themeIds = {
  day: 'lac-rouge-jour',
  night: 'lac-rouge-nuit',
  city: 'ville-de-nuit',
} as const

const colorTokens = [
  'sky-top', 'sky-low', 'ridge', 'salt', 'lake', 'lake-deep', 'tree',
  'panel', 'raised', 'line', 'fg', 'muted', 'accent', 'accent-fg',
  'blue', 'warn', 'ok', 'error', 'add', 'del',
] as const

export type ColorToken = (typeof colorTokens)[number]
export { colorTokens }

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


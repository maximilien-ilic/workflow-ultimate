import { WCAG_AA_NORMAL_TEXT_CONTRAST } from '../../../shared/theme-settings'
import { defaultBackground } from '../../../shared/appearance-settings'
import type { AppTheme } from '../../../shared/theme-settings'
import type { KdePalette } from '../../../shared/ipc'
import {
  activeTheme, builtInThemes, colorTokens, contrast, defaultThemeId,
  type ThemeColors, type ThemeSettings,
} from './theme'

export type ThemeStorage = {
  read: () => ThemeSettings
  write: (settings: ThemeSettings) => void
}

const legacyKey = 'wu.app-theme'
export const defaultThemeSettings: ThemeSettings = { active: defaultThemeId, custom: [] }

export function readLegacyTheme(): ThemeSettings | undefined {
  try {
    const legacy = localStorage.getItem(legacyKey)
    if (legacy === 'dark') return { active: builtInThemes[1].id, custom: [] }
    if (legacy === 'light') return defaultThemeSettings
  } catch {
    // Le stockage du renderer peut être indisponible.
  }
}

export function forgetLegacyTheme() {
  try {
    localStorage.removeItem(legacyKey)
  } catch {
    // Le réglage validé sur disque reste prioritaire.
  }
}

let settings = readLegacyTheme() ?? defaultThemeSettings
let storage: ThemeStorage | undefined
let kde: KdePalette = {}
let colors = activeTheme(settings).colors
let scheme = activeTheme(settings).scheme
// Le mode KDE peut remplacer le thème choisi par un thème du mode opposé.
let applied: AppTheme = activeTheme(settings)
const listeners = new Set<() => void>()

function hexColor(value: string): string {
  const channels = value.match(/\d+/g) ?? []
  return '#' + channels.map((channel) => Number(channel).toString(16).padStart(2, '0')).join('')
}

function effectiveColors(base: ThemeColors, palette: KdePalette): ThemeColors {
  const next = { ...base }
  if (palette.background && palette.foreground) {
    next.panel = hexColor(palette.background)
    const foreground = hexColor(palette.foreground)
    next.fg = foreground
    if (contrast(next.raised, foreground) < WCAG_AA_NORMAL_TEXT_CONTRAST) next.raised = next.panel
  }
  if (palette.accent) {
    next.accent = hexColor(palette.accent)
    if (contrast(next.accent, next['accent-fg']) < WCAG_AA_NORMAL_TEXT_CONTRAST) {
      const [day, night] = builtInThemes
      const dark = night.colors.panel
      const light = day.colors['accent-fg']
      next['accent-fg'] = contrast(next.accent, dark) >= contrast(next.accent, light) ? dark : light
    }
  }
  return next
}

function applyLook(root: HTMLElement, { skin, radius }: AppTheme) {
  if (skin) root.dataset.skin = skin
  else delete root.dataset.skin
  if (radius === undefined) root.style.removeProperty('--radius')
  else root.style.setProperty('--radius', `${radius}px`)
}

function applyTheme() {
  const theme = activeTheme(settings)
  scheme = kde.scheme ?? theme.scheme
  const base = scheme === theme.scheme ? theme : builtInThemes[scheme === 'dark' ? 1 : 0]
  applied = base
  const next = effectiveColors(base.colors, kde)
  const root = document.documentElement
  root.dataset.theme = theme.id
  root.style.colorScheme = scheme
  applyLook(root, base)
  for (const token of colorTokens) root.style.setProperty('--' + token, next[token])
  colors = next
  for (const listener of listeners) listener()
}

export function initializeTheme(adapter?: ThemeStorage) {
  storage = adapter
  applyThemeSettings(adapter?.read() ?? settings)
}

export function applyThemeSettings(next: ThemeSettings) {
  settings = next
  applyTheme()
}

export function setThemeSettings(next: ThemeSettings) {
  applyThemeSettings(next)
  storage?.write(next)
}

export const getThemeSettings = () => settings
export const getThemeColors = () => colors
export const getThemeBackground = () => applied.background ?? defaultBackground
export const getThemeEffect = () => applied.effect
export const getThemeScheme = () => scheme

export function subscribeTheme(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function setKdePalette(palette: KdePalette) {
  if (palette.background === kde.background && palette.foreground === kde.foreground &&
      palette.accent === kde.accent && palette.scheme === kde.scheme) return
  kde = palette
  applyTheme()
}

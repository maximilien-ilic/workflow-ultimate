import { WCAG_AA_NORMAL_TEXT_CONTRAST, type ThemeColors } from '../../../shared/theme-settings'
import { black, mix, readable, surfaceContrast, white } from '../shell/surface-contrast'
import { contrast } from '../shell/theme'

const maxChannel = 255
const themeTint = 0.35
const brightTint = 0.24
const hexChannel = (value: number) => value.toString(16).padStart(2, '0')

function distinctColor(color: string, background: string, ink: string, used: Set<string>): string {
  if (!used.has(color)) return color
  // Le canal bleu modifie peu la luminance. Près de l’encre, il offre au moins 16
  // valeurs lisibles, même quand les deux encres ont le même contraste.
  for (const base of [color, ink]) {
    const blue = Number.parseInt(base.slice(5), 16)
    for (let distance = 0; distance <= maxChannel; distance++) {
      for (const channel of [blue - distance, blue + distance]) {
        if (channel < 0 || channel > maxChannel) continue
        const candidate = base.slice(0, 5) + hexChannel(channel)
        if (!used.has(candidate) && contrast(candidate, background) >= WCAG_AA_NORMAL_TEXT_CONTRAST) return candidate
      }
    }
  }
  throw new Error('Palette ANSI épuisée')
}

export function ansiColors({ panel, accent, ok, warn, blue, error }: ThemeColors, opacity = 100) {
  const { background, ink } = surfaceContrast(panel, opacity)
  const light = ink === black
  const gray = readable(light ? white : black, background, ink)
  const midGray = mix(gray, ink, 0.25)
  const strongGray = mix(gray, ink, 0.5)

  const used = new Set<string>()
  const unique = (color: string) => {
    const candidate = distinctColor(color, background, ink, used)
    used.add(candidate)
    return candidate
  }

  // Les teintes ANSI gardent leur sens même quand l’accent du thème est bleu.
  const tone = (hue: string, token: string) => readable(mix(hue, token, themeTint), background, ink)
  const bright = (color: string) => mix(color, ink, brightTint)
  const red = tone('#d93143', accent)
  const green = tone('#279853', ok)
  const yellow = tone('#c59021', warn)
  const ansiBlue = tone('#3c68df', blue)
  const magenta = tone('#b548bc', error)
  const cyan = tone('#15999d', blue)
  return {
    black: unique(light ? black : gray),
    brightBlack: unique(light ? strongGray : midGray),
    white: unique(light ? gray : strongGray),
    brightWhite: unique(light ? midGray : white),
    red: unique(red), brightRed: unique(bright(red)),
    green: unique(green), brightGreen: unique(bright(green)),
    yellow: unique(yellow), brightYellow: unique(bright(yellow)),
    blue: unique(ansiBlue), brightBlue: unique(bright(ansiBlue)),
    magenta: unique(magenta), brightMagenta: unique(bright(magenta)),
    cyan: unique(cyan), brightCyan: unique(bright(cyan)),
  }
}

import { WCAG_AA_NORMAL_TEXT_CONTRAST, type ThemeColors } from '../../../shared/theme-settings'
import { contrast } from '../shell/theme'

const black = '#000000'
const white = '#ffffff'
const rgbOffsets = [1, 3, 5]
const contrastSteps = 10
const themeTint = 0.35
const brightTint = 0.24

function mix(from: string, to: string, fraction: number): string {
  const channel = (color: string, offset: number) => Number.parseInt(color.slice(offset, offset + 2), 16)
  return '#' + rgbOffsets.map((offset) => {
    const value = channel(from, offset) * (1 - fraction) + channel(to, offset) * fraction
    return Math.round(value).toString(16).padStart(2, '0')
  }).join('')
}

function readable(color: string, background: string, ink: string): string {
  if (contrast(color, background) >= WCAG_AA_NORMAL_TEXT_CONTRAST) return color
  let low = 0
  let high = 1
  for (let step = 0; step < contrastSteps; step++) {
    const fraction = (low + high) / 2
    if (contrast(mix(color, ink, fraction), background) >= WCAG_AA_NORMAL_TEXT_CONTRAST) high = fraction
    else low = fraction
  }
  return mix(color, ink, high)
}

export function ansiColors({ panel, accent, ok, warn, blue, error }: ThemeColors) {
  const light = contrast(panel, black) >= contrast(panel, white)
  const ink = light ? black : white
  const gray = readable(light ? white : black, panel, ink)
  const midGray = mix(gray, ink, 0.25)
  const strongGray = mix(gray, ink, 0.5)

  // Les teintes ANSI gardent leur sens même quand l’accent du thème est bleu.
  const tone = (hue: string, token: string) => readable(mix(hue, token, themeTint), panel, ink)
  const bright = (color: string) => mix(color, ink, brightTint)
  const red = tone('#d93143', accent)
  const green = tone('#279853', ok)
  const yellow = tone('#c59021', warn)
  const ansiBlue = tone('#3c68df', blue)
  const magenta = tone('#b548bc', error)
  const cyan = tone('#15999d', blue)
  return {
    black: light ? black : gray,
    brightBlack: light ? strongGray : midGray,
    white: light ? gray : strongGray,
    brightWhite: light ? midGray : white,
    red, brightRed: bright(red),
    green, brightGreen: bright(green),
    yellow, brightYellow: bright(yellow),
    blue: ansiBlue, brightBlue: bright(ansiBlue),
    magenta, brightMagenta: bright(magenta),
    cyan, brightCyan: bright(cyan),
  }
}

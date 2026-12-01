import { WCAG_AA_NORMAL_TEXT_CONTRAST } from '../../../shared/theme-settings'
import { contrast } from './theme'

export const black = '#000000'
export const white = '#ffffff'
const rgbOffsets = [1, 3, 5]
const contrastSteps = 10

export function mix(from: string, to: string, fraction: number): string {
  const channel = (color: string, offset: number) => Number.parseInt(color.slice(offset, offset + 2), 16)
  return '#' + rgbOffsets.map((offset) => {
    const value = channel(from, offset) * (1 - fraction) + channel(to, offset) * fraction
    return Math.round(value).toString(16).padStart(2, '0')
  }).join('')
}

export function readable(color: string, background: string, ink: string): string {
  const backgroundContrast = contrast(background, ink)
  // Rester du côté de l’encre pour que les variantes mélangées avec elle restent lisibles.
  const fits = (candidate: string) => contrast(candidate, ink) < backgroundContrast &&
    contrast(candidate, background) >= WCAG_AA_NORMAL_TEXT_CONTRAST
  if (fits(color)) return color
  let low = 0
  let high = 1
  for (let step = 0; step < contrastSteps; step++) {
    const fraction = (low + high) / 2
    if (fits(mix(color, ink, fraction))) high = fraction
    else low = fraction
  }
  return mix(color, ink, high)
}

// Le fond peut changer à chaque pixel. Les extrêmes noir et blanc bornent tous les mélanges sRGB.
export function surfaceContrast(panel: string, opacity: number) {
  const ink = contrast(panel, black) >= contrast(panel, white) ? black : white
  const background = mix(panel, ink, 1 - opacity / 100)
  // Les thèmes personnels peuvent placer le panneau entre les deux encres.
  return { background: contrast(background, ink) >= WCAG_AA_NORMAL_TEXT_CONTRAST ? background : panel, ink }
}

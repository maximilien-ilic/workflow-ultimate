import { z } from 'zod'

export const backgroundLabels = {
  derive: 'Dérive',
  lac: 'Lac',
  brume: 'Brume',
  flou: 'Paysage flou',
  vergers: 'Vergers',
  aurore: 'Aurore',
  abysses: 'Abysses',
  braises: 'Braises',
  pluie: 'Nuit pluvieuse',
  phosphore: 'Phosphore',
  reflets: 'Reflets',
  nuit: 'Nuit',
  azur: 'Azur',
} as const
const selectableBackgrounds = Object.keys(backgroundLabels) as (keyof typeof backgroundLabels)[]
// « Horizon néon » est réservé aux thèmes : il n’est pas proposé dans la liste des fonds.
export const backgrounds = [...selectableBackgrounds, 'horizon'] as const
export type Background = (typeof backgrounds)[number]
export const defaultBackground: Background = 'lac'

export const effectLabels = {
  none: 'Aucun',
  snow: 'Neige',
  petals: 'Pétales',
  embers: 'Braises',
  bubbles: 'Bulles',
  rain: 'Pluie',
  stars: 'Étoiles',
  leaves: 'Feuilles',
} as const
export type Effect = keyof typeof effectLabels
export const effects = Object.keys(effectLabels) as Effect[]

// Valeur qui laisse le thème décider.
export const themeChoice = 'auto'
export const themeChoiceLabel = 'Selon le thème'

export const snowModes = {
  auto: 'Automatique (25 novembre – 6 janvier)',
  always: 'Toujours',
  never: 'Jamais',
} as const

export const densityLabels = { compact: 'Compacte', comfortable: 'Confortable' } as const
export type Density = keyof typeof densityLabels

export const minTerminalOpacity = 70
export const minPanelOpacity = 74
export const maxOpacity = 100
export const minEffectIntensity = 10
export const maxEffectIntensity = 100

const opacity = (min: number) => z.number().int().min(min).max(maxOpacity)

// Un champ périmé ou invalide ne doit ni effacer une ancienne valeur ni annuler les autres réglages.
export const appearanceSchema = z.object({
  background: z.enum([themeChoice, ...selectableBackgrounds]).optional().catch(undefined),
  terminalOpacity: opacity(minTerminalOpacity).optional().catch(undefined),
  panelOpacity: opacity(minPanelOpacity).optional().catch(undefined),
  liveBackground: z.boolean().optional().catch(undefined),
  snow: z.enum(Object.keys(snowModes) as (keyof typeof snowModes)[]).optional().catch(undefined),
  effect: z.enum([themeChoice, ...effects]).optional().catch(undefined),
  effectIntensity: z.number().int().min(minEffectIntensity).max(maxEffectIntensity).optional().catch(undefined),
  density: z.enum(Object.keys(densityLabels) as Density[]).optional().catch(undefined),
  ligatures: z.boolean().optional().catch(undefined),
}).transform(({ background, terminalOpacity, panelOpacity, liveBackground, snow, effect, effectIntensity, density, ligatures }) => ({
  ...(background !== undefined && { background }),
  ...(terminalOpacity !== undefined && { terminalOpacity }),
  ...(panelOpacity !== undefined && { panelOpacity }),
  ...(liveBackground !== undefined && { liveBackground }),
  ...(snow !== undefined && { snow }),
  ...(effect !== undefined && { effect }),
  ...(effectIntensity !== undefined && { effectIntensity }),
  ...(density !== undefined && { density }),
  ...(ligatures !== undefined && { ligatures }),
})).optional().catch(undefined)

export type Appearance = NonNullable<z.output<typeof appearanceSchema>>

export const defaultAppearance: Required<Appearance> = {
  background: themeChoice,
  terminalOpacity: 74,
  panelOpacity: 78,
  liveBackground: true,
  snow: 'auto',
  effect: themeChoice,
  effectIntensity: 60,
  density: 'compact',
  ligatures: false,
}

import { z } from 'zod'

export const backgroundLabels = {
  derive: 'Dérive',
  lac: 'Lac',
  brume: 'Brume',
  flou: 'Paysage flou',
} as const
export type Background = keyof typeof backgroundLabels

export const snowModes = {
  auto: 'Automatique (25 novembre – 6 janvier)',
  always: 'Toujours',
  never: 'Jamais',
} as const

export const minTerminalOpacity = 70
export const minPanelOpacity = 74
export const maxOpacity = 100

const opacity = (min: number) => z.number().int().min(min).max(maxOpacity)

// Un champ périmé ou invalide ne doit ni effacer une ancienne valeur ni annuler les autres réglages.
export const appearanceSchema = z.object({
  background: z.enum(Object.keys(backgroundLabels) as Background[]).optional().catch(undefined),
  terminalOpacity: opacity(minTerminalOpacity).optional().catch(undefined),
  panelOpacity: opacity(minPanelOpacity).optional().catch(undefined),
  liveBackground: z.boolean().optional().catch(undefined),
  snow: z.enum(Object.keys(snowModes) as (keyof typeof snowModes)[]).optional().catch(undefined),
}).transform(({ background, terminalOpacity, panelOpacity, liveBackground, snow }) => ({
  ...(background !== undefined && { background }),
  ...(terminalOpacity !== undefined && { terminalOpacity }),
  ...(panelOpacity !== undefined && { panelOpacity }),
  ...(liveBackground !== undefined && { liveBackground }),
  ...(snow !== undefined && { snow }),
})).optional().catch(undefined)

export type Appearance = NonNullable<z.output<typeof appearanceSchema>>

export const defaultAppearance: Required<Appearance> = {
  background: 'lac',
  terminalOpacity: 74,
  panelOpacity: 78,
  liveBackground: true,
  snow: 'auto',
}

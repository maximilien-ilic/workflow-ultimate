import type { ThemeColors } from '../../../shared/theme-settings'
import { Color, type Fog, type HemisphereLight, type Scene } from 'three'
import { lacquerColor, type Materials } from './materials'

const surfaces = {
  salt: 'salt',
  lake: 'lake',
  tree: 'tree',
  wall: 'panel',
  roof: 'accent',
  trim: 'blue',
  deep: 'lake-deep',
  raised: 'raised',
  lit: 'warn',
  green: 'ok',
  ridge: 'ridge',
  path: 'line',
  sky: 'sky-low',
} as const satisfies Record<string, keyof ThemeColors>

export function recolorCity(
  colors: ThemeColors,
  materials: Materials,
  scene: Scene,
  fog: Fog,
  hemi: HemisphereLight,
) {
  const { town } = materials
  for (const key of Object.keys(surfaces) as (keyof typeof surfaces)[]) {
    town[key].color.copy(lacquerColor(colors[surfaces[key]]))
  }
  town.wall.color.lerp(town.salt.color, 0.6)
  town.lit.emissive.copy(town.lit.color)
  town.lit.emissiveIntensity = 0.45
  scene.background = town.sky.color
  fog.color.copy(town.sky.color)
  hemi.color.copy(town.sky.color).lerp(new Color('#ffffff'), 0.55)
  hemi.groundColor.copy(town.lake.color)
}

import type { Background } from '../../../shared/appearance-settings'
import { fillSky, paintHalos, translucent, type Halo, type Stop } from './background-paint'
import type { ThemeColors } from './theme'

type Ctx = CanvasRenderingContext2D
type SoftKind = Exclude<Background, 'derive' | 'lac' | 'brume' | 'flou' | 'aurore' | 'abysses' | 'horizon'>
export type SoftScene = { stops: readonly Stop[]; halos: (phase: number) => Halo[] }

const fullCircle = 2 * Math.PI
const wave = (phase: number, frequency: number, offset: number) => Math.sin(phase * frequency + offset)

const cityLightCount = 22
const cityLightColors = ['accent', 'blue', 'tree', 'warn'] as const

// Suite déterministe : les lumières gardent leur place d’un rendu à l’autre.
function seededRandom(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647
}

const placeLight = seededRandom(51)
const cityLights = Array.from({ length: cityLightCount }, (_, index) => ({
  x: placeLight(), y: 0.25 + placeLight() * 0.7, radius: 0.02 + placeLight() * 0.06,
  frequency: 0.6 + placeLight(), color: cityLightColors[index % cityLightColors.length]!,
}))

export const softScenes: Record<SoftKind, SoftScene> = {
  vergers: {
    stops: [['sky-top', 0], ['sky-low', 0.5], ['salt', 1]],
    halos: (phase) => [
      [0.1 + wave(phase, 0.2, 0) * 0.05, 0.1, 0.45, 'lake', 0.75],
      [0.95, 0.3 + wave(phase, 0.17, 1) * 0.06, 0.4, 'tree', 0.5],
      [0.55, 1, 0.55, 'lake', 0.5],
    ],
  },
  braises: {
    stops: [['sky-top', 0], ['ridge', 0.55], ['lake-deep', 1]],
    halos: (phase) => Array.from({ length: 5 }, (_, index): Halo => [
      0.1 + index * 0.2, 1.02, 0.24 + wave(phase, 1.3, index * 1.7) * 0.03,
      index % 2 ? 'warn' : 'lake', 0.5 + wave(phase, 1.9, index) * 0.12,
    ]),
  },
  pluie: {
    stops: [['sky-top', 0], ['ridge', 0.7], ['lake-deep', 1]],
    halos: (phase) => cityLights.map(({ x, y, radius, frequency, color }, index): Halo => [
      x, y, radius * (1 + 0.1 * wave(phase, 0.8, index)), color, 0.34 + 0.14 * wave(phase, frequency, index),
    ]),
  },
  reflets: {
    stops: [['sky-top', 0], ['sky-low', 1]],
    halos: (phase) => [
      [0.2 + wave(phase, 0.2, 0) * 0.1, 0.25, 0.4, 'accent', 0.55],
      [0.8, 0.3 + wave(phase, 0.16, 1) * 0.1, 0.42, 'lake', 0.7],
      [0.5 + wave(phase, 0.13, 2) * 0.14, 0.95, 0.46, 'warn', 0.4],
      [0.05, 0.95, 0.36, 'tree', 0.6],
    ],
  },
  nuit: {
    stops: [['sky-top', 0], ['ridge', 0.6], ['lake-deep', 1]],
    halos: (phase) => [
      [0.2 + wave(phase, 0.15, 0) * 0.05, 0.2, 0.46, 'accent', 0.42],
      [0.85, 0.72 + wave(phase, 0.13, 1) * 0.05, 0.5, 'blue', 0.4],
    ],
  },
  azur: {
    stops: [['sky-top', 0], ['ridge', 0.5], ['lake-deep', 1]],
    halos: (phase) => [
      [0.75 + wave(phase, 0.12, 0) * 0.06, 0.2, 0.5, 'lake', 0.5],
      [0.1, 0.9, 0.46, 'sky-low', 0.45],
    ],
  },
  phosphore: {
    stops: [['lake-deep', 0], ['lake-deep', 1]],
    halos: () => [[0.5, 0.45, 0.62, 'lake', 0.75]],
  },
}

const auroraCurtains = ['blue', 'ok', 'accent'] as const

function paintCurtain(ctx: Ctx, color: string, index: number, phase: number) {
  const { width, height } = ctx.canvas
  for (let x = 0; x < width; x++) {
    const across = x / width
    const top = height * (0.2 + index * 0.1 + wave(phase, 0.22, across * 5 + index * 2) * 0.1 +
      wave(phase, -0.15, across * 11 + index) * 0.04)
    const length = height * (0.26 + wave(phase, 0.3, across * 7 + index) * 0.1)
    const opacity = (0.2 + 0.16 * wave(phase, 0.5, across * 17 + index * 3)) * (0.6 + 0.4 * Math.sin(across * 3.1 + index))
    const start = top - length * 0.25
    const gradient = ctx.createLinearGradient(0, start, 0, top + length)
    gradient.addColorStop(0, translucent(color, 0))
    gradient.addColorStop(0.25, translucent(color, opacity))
    gradient.addColorStop(1, translucent(color, 0))
    ctx.fillStyle = gradient
    ctx.fillRect(x, start, 1, length * 1.25)
  }
}

function paintHills(ctx: Ctx, color: string) {
  const { width, height } = ctx.canvas
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(0, height)
  for (let x = 0; x <= width; x += 2) ctx.lineTo(x, height * (0.86 - Math.abs(Math.sin((x / width) * 9 + 1)) * 0.09))
  ctx.lineTo(width, height)
  ctx.fill()
}

export function paintAurora(ctx: Ctx, colors: ThemeColors, phase: number) {
  fillSky(ctx, colors, [['sky-top', 0], ['ridge', 0.6], ['lake-deep', 1]])
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  auroraCurtains.forEach((token, index) => paintCurtain(ctx, colors[token], index, phase))
  ctx.restore()
  paintHills(ctx, colors['lake-deep'])
}

const sunbeamCount = 7
const sunbeamColor = '#aaf0ff'
const sunbeamReach = 0.85

export function paintAbyss(ctx: Ctx, colors: ThemeColors, phase: number) {
  const { width, height } = ctx.canvas
  fillSky(ctx, colors, [['sky-low', 0], ['lake', 0.3], ['lake-deep', 1]])
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  const bottom = height * sunbeamReach
  const beam = ctx.createLinearGradient(0, 0, 0, bottom)
  beam.addColorStop(0, translucent(sunbeamColor, 0.2))
  beam.addColorStop(1, translucent(sunbeamColor, 0))
  ctx.fillStyle = beam
  for (let index = 0; index < sunbeamCount; index++) {
    const x = width * (0.05 + index * 0.15 + wave(phase, 0.2, index) * 0.03)
    ctx.globalAlpha = 0.4 + 0.4 * wave(phase, 0.5, index * 2)
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x + width * 0.05, 0)
    ctx.lineTo(x + width * (0.16 + index * 0.01), bottom)
    ctx.lineTo(x + width * 0.02, bottom)
    ctx.fill()
  }
  ctx.restore()
}

const horizonAt = 0.58
const sunRadius = 0.24
const sunBands = 7
const gridColumns = 18
const gridRows = 16
// Les traits gardent la même épaisseur apparente dans les aperçus.
const horizonReferenceHeight = 800

function paintSun(ctx: Ctx, colors: ThemeColors, horizon: number) {
  const { width, height } = ctx.canvas
  const unit = height / horizonReferenceHeight
  const radius = height * sunRadius
  const bandGap = radius * 0.16
  const glow = ctx.createLinearGradient(0, horizon - radius * 1.5, 0, horizon)
  glow.addColorStop(0, colors.warn)
  glow.addColorStop(1, colors.lake)
  ctx.save()
  ctx.beginPath()
  ctx.arc(width / 2, horizon - radius * 0.42, radius, 0, fullCircle)
  ctx.clip()
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, width, horizon)
  ctx.fillStyle = colors.tree
  for (let band = 0; band < sunBands; band++) {
    ctx.fillRect(0, horizon - band * bandGap - 2 * unit, width, (8 - band) * unit)
  }
  ctx.restore()
}

function paintGrid(ctx: Ctx, color: string, horizon: number, phase: number) {
  const { width, height } = ctx.canvas
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 1.4 * height / horizonReferenceHeight
  ctx.globalAlpha = 0.75
  ctx.beginPath()
  for (let column = -gridColumns; column <= gridColumns; column++) {
    ctx.moveTo(width / 2 + column * width * 0.022, horizon)
    ctx.lineTo(width / 2 + column * width * 0.17, height)
  }
  ctx.stroke()
  for (let row = 0; row < gridRows; row++) {
    const depth = (row + (phase * 0.55) % 1) / gridRows
    const y = horizon + (height - horizon) * depth ** 2
    ctx.globalAlpha = 0.2 + depth * 0.7
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(width, y)
    ctx.stroke()
  }
  ctx.restore()
}

export function paintHorizon(ctx: Ctx, colors: ThemeColors, phase: number) {
  const { width, height } = ctx.canvas
  const horizon = height * horizonAt
  fillSky(ctx, colors, [['sky-top', 0], ['ridge', 0.65], ['tree', 1]], [0, 0, 0, horizon])
  paintSun(ctx, colors, horizon)
  ctx.fillStyle = colors['lake-deep']
  ctx.fillRect(0, horizon, width, height - horizon)
  paintGrid(ctx, colors.accent, horizon, phase)
  paintHalos(ctx, colors, [[0.5, horizonAt, 0.4, 'lake', 0.3]])
}

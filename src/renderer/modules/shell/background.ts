import type { Background } from '../../../shared/appearance-settings'
import { drawLandscape, sceneHeight, sceneWidth } from './landscape'
import { fillSky, paintHalos, type Halo, type Stop } from './background-paint'
import { paintAbyss, paintAurora, paintHorizon, softScenes, type SoftScene } from './background-scenes'
import type { ThemeColors } from './theme'

const lakeStops: Stop[] = [
  ['sky-top', 0], ['sky-low', 0.36], ['salt', 0.52], ['lake', 0.8], ['lake-deep', 1],
]
const driftStops: Stop[] = [
  ['lake-deep', 0], ['lake', 0.34], ['salt', 0.62], ['sky-low', 0.78], ['sky-top', 1],
]
const mist: Halo[] = [
  [0.02, 0.02, 0.62, 'sky-low', 1],
  [0.98, 0.05, 0.46, 'sky-top', 0.55],
  [0.95, 1, 0.58, 'lake', 0.62],
  [0.2, 1.05, 0.46, 'lake', 0.35],
  [0.55, 0.45, 0.34, 'salt', 0.8],
]
const drift: Halo[] = [
  [0.08, 0.12, 0.5, 'tree', 0.55],
  [0.38, 0.34, 0.36, 'salt', 0.55],
  [0.9, 0.8, 0.46, 'lake', 0.8],
  [0.66, 0.05, 0.4, 'sky-top', 0.7],
  [0.5, 1, 0.4, 'lake-deep', 0.55],
]

function lakeHalos(phase: number): Halo[] {
  return [
    [0.8 + Math.sin(phase * 0.31) * 0.1, 0.6 + Math.cos(phase * 0.23) * 0.05, 0.42, 'salt', 0.65],
    [0.14 + Math.cos(phase * 0.27) * 0.08, 0.88, 0.5, 'tree', 0.45],
    [0.5 + Math.sin(phase * 0.19) * 0.3, 0.98, 0.3, 'lake', 0.5],
    [0.3 + Math.sin(phase * 0.15) * 0.16, 0.12, 0.34, 'sky-low', 0.4],
  ]
}

function drawBlur(ctx: CanvasRenderingContext2D, colors: ThemeColors, width: number, height: number) {
  const source = new OffscreenCanvas(width * 2, height * 2)
  const landscape = source.getContext('2d')
  if (!landscape) return
  landscape.scale(source.width / sceneWidth, source.height / sceneHeight)
  // Les opérations de dessin sont communes aux deux contextes Canvas 2D.
  drawLandscape(landscape, colors)
  const bleed = width / 12
  ctx.save()
  ctx.filter = `blur(${width / 70}px)`
  ctx.drawImage(source, -bleed, -bleed, width + bleed * 2, height + bleed * 2)
  ctx.restore()
}

function paintClassic(
  ctx: CanvasRenderingContext2D, colors: ThemeColors, kind: 'lac' | 'derive' | 'brume', phase: number,
) {
  const { width, height } = ctx.canvas
  if (kind === 'lac') fillSky(ctx, colors, lakeStops, [0, 0, width * 0.12, height])
  if (kind === 'derive') fillSky(ctx, colors, driftStops, [0, height, width, 0])
  paintHalos(ctx, colors, kind === 'lac' ? lakeHalos(phase) : kind === 'derive' ? drift : mist)
}

function paintSoft(ctx: CanvasRenderingContext2D, colors: ThemeColors, { stops, halos }: SoftScene, phase: number) {
  fillSky(ctx, colors, stops)
  paintHalos(ctx, colors, halos(phase))
}

export function paintBackground(
  ctx: CanvasRenderingContext2D, colors: ThemeColors, kind: Background, phase = 0,
) {
  const { width, height } = ctx.canvas
  ctx.fillStyle = colors.salt
  ctx.fillRect(0, 0, width, height)
  switch (kind) {
    case 'flou': return drawBlur(ctx, colors, width, height)
    case 'lac':
    case 'derive':
    case 'brume': return paintClassic(ctx, colors, kind, phase)
    case 'aurore': return paintAurora(ctx, colors, phase)
    case 'abysses': return paintAbyss(ctx, colors, phase)
    case 'horizon': return paintHorizon(ctx, colors, phase)
    default: return paintSoft(ctx, colors, softScenes[kind], phase)
  }
}

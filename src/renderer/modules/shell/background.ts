import type { Background } from '../../../shared/appearance-settings'
import { drawLandscape, sceneHeight, sceneWidth } from './landscape'
import type { ThemeColors } from './theme'

type Stop = readonly [keyof ThemeColors, number]
type Halo = readonly [number, number, number, keyof ThemeColors, number]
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

export function paintBackground(
  ctx: CanvasRenderingContext2D, colors: ThemeColors, kind: Background, phase = 0,
) {
  const { width, height } = ctx.canvas
  ctx.fillStyle = colors.salt
  ctx.fillRect(0, 0, width, height)
  if (kind === 'flou') {
    drawBlur(ctx, colors, width, height)
    return
  }
  if (kind !== 'brume') {
    const diagonal = kind === 'derive'
    const gradient = diagonal
      ? ctx.createLinearGradient(0, height, width, 0)
      : ctx.createLinearGradient(0, 0, width * 0.12, height)
    for (const [token, at] of diagonal ? driftStops : lakeStops) gradient.addColorStop(at, colors[token])
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, width, height)
  }
  const halos = kind === 'lac' ? lakeHalos(phase) : kind === 'derive' ? drift : mist
  for (const [x, y, radius, token, opacity] of halos) {
    const glow = ctx.createRadialGradient(x * width, y * height, 0, x * width, y * height, radius * width)
    for (const [at, weight] of [[0, 1], [0.35, 0.78], [0.7, 0.25], [1, 0]] as const) {
      const alpha = Math.round(opacity * weight * 255).toString(16).padStart(2, '0')
      glow.addColorStop(at, colors[token] + alpha)
    }
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, width, height)
  }
}

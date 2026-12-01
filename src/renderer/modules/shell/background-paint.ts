import type { ThemeColors } from './theme'

export type Stop = readonly [keyof ThemeColors, number]
export type Halo = readonly [x: number, y: number, radius: number, color: keyof ThemeColors, opacity: number]

const haloFalloff = [[0, 1], [0.35, 0.78], [0.7, 0.25], [1, 0]] as const
const maxChannel = 255

export function translucent(color: string, opacity: number): string {
  const alpha = Math.round(Math.min(1, Math.max(0, opacity)) * maxChannel)
  return color + alpha.toString(16).padStart(2, '0')
}

export function fillSky(
  ctx: CanvasRenderingContext2D, colors: ThemeColors, stops: readonly Stop[],
  [fromX, fromY, toX, toY]: readonly [number, number, number, number] = [0, 0, 0, ctx.canvas.height],
) {
  const gradient = ctx.createLinearGradient(fromX, fromY, toX, toY)
  for (const [token, at] of stops) gradient.addColorStop(at, colors[token])
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
}

export function paintHalos(ctx: CanvasRenderingContext2D, colors: ThemeColors, halos: readonly Halo[]) {
  const { width, height } = ctx.canvas
  for (const [x, y, radius, token, opacity] of halos) {
    const glow = ctx.createRadialGradient(x * width, y * height, 0, x * width, y * height, radius * width)
    for (const [at, weight] of haloFalloff) glow.addColorStop(at, translucent(colors[token], opacity * weight))
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, width, height)
  }
}

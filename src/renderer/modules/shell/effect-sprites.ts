import type { DriftEffect } from './effect-model'

export type SpriteEffect = DriftEffect | 'stars'
type Ctx = OffscreenCanvasRenderingContext2D

const spriteSize = 64
const glowRadius = 30
const fullCircle = 2 * Math.PI
const petalColors = ['#f79ab8', '#ffd3e0']
const leafColors = ['#d8572a', '#e09f3e']

function drawGlow(ctx: Ctx, stops: readonly (readonly [number, string])[]) {
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, glowRadius)
  for (const [at, color] of stops) glow.addColorStop(at, color)
  ctx.fillStyle = glow
  ctx.beginPath()
  ctx.arc(0, 0, glowRadius, 0, fullCircle)
  ctx.fill()
}

function drawPetal(ctx: Ctx, color: string) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(0, 26)
  ctx.bezierCurveTo(-26, 8, -20, -24, -4, -22)
  ctx.lineTo(0, -16)
  ctx.lineTo(4, -22)
  ctx.bezierCurveTo(20, -24, 26, 8, 0, 26)
  ctx.fill()
}

function drawLeaf(ctx: Ctx, color: string) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(0, 28)
  ctx.bezierCurveTo(-24, 6, -14, -22, 0, -28)
  ctx.bezierCurveTo(14, -22, 24, 6, 0, 28)
  ctx.fill()
  ctx.strokeStyle = 'rgb(80 20 10 / 50%)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(0, 28)
  ctx.lineTo(0, -20)
  ctx.stroke()
}

function drawBubble(ctx: Ctx) {
  ctx.strokeStyle = 'rgb(220 250 255 / 80%)'
  ctx.lineWidth = 2.5
  ctx.beginPath()
  ctx.arc(0, 0, 26, 0, fullCircle)
  ctx.stroke()
  ctx.fillStyle = 'rgb(255 255 255 / 16%)'
  ctx.fill()
  ctx.fillStyle = 'rgb(255 255 255 / 85%)'
  ctx.beginPath()
  ctx.arc(-9, -10, 5, 0, fullCircle)
  ctx.fill()
}

const drawings: Record<SpriteEffect, ((ctx: Ctx) => void)[]> = {
  petals: petalColors.map((color) => (ctx: Ctx) => drawPetal(ctx, color)),
  leaves: leafColors.map((color) => (ctx: Ctx) => drawLeaf(ctx, color)),
  bubbles: [drawBubble],
  embers: [(ctx) => drawGlow(ctx, [
    [0, '#fff3c4'], [0.2, '#ffb347'], [0.5, 'rgb(255 90 30 / 50%)'], [1, 'rgb(255 60 20 / 0%)'],
  ])],
  stars: [(ctx) => drawGlow(ctx, [
    [0, '#fff'], [0.15, 'rgb(255 255 255 / 90%)'], [0.4, 'rgb(190 220 255 / 25%)'], [1, 'rgb(190 220 255 / 0%)'],
  ])],
}

// Les formes sont dessinées une fois puis copiées à chaque image.
export function createSprites(effect: SpriteEffect): OffscreenCanvas[] {
  return drawings[effect].map((draw) => {
    const canvas = new OffscreenCanvas(spriteSize, spriteSize)
    const ctx = canvas.getContext('2d')
    ctx?.translate(spriteSize / 2, spriteSize / 2)
    if (ctx) draw(ctx)
    return canvas
  })
}

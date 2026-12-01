import type { Effect } from '../../../shared/appearance-settings'
import { advanceParticle, advanceRain, createParticles, particleCount, particleLook, type Particle } from './effect-model'
import { createSprites, type SpriteEffect } from './effect-sprites'
import { advanceFlake, capDepth, drawStar, flakeAlpha, flakeRadius, growCap, isDrawnFlake } from './snow-model'

export const effectWidth = 768
export const effectHeight = 480
const fullCircle = 2 * Math.PI
const capStep = 7
const capMargin = 12
const capAlpha = 0.93
const starAlpha = 0.8
const starSkyFraction = 0.75
const splashStart = 0.9
const splashDepth = 0.6

export type TileTop = { left: number; right: number; top: number }
export type Frame = { elapsed: number; seconds: number; wind: number; tiles: readonly TileTop[] }
export type Painter = (ctx: CanvasRenderingContext2D, frame: Frame) => void

function paintCaps(ctx: CanvasRenderingContext2D, tiles: readonly TileTop[], growth: number) {
  ctx.globalAlpha = capAlpha
  for (const { left, right, top } of tiles) {
    const from = left + capMargin
    const to = right - capMargin
    ctx.beginPath()
    ctx.moveTo(from - 6, top + 2)
    for (let x = from; x <= to; x += capStep) ctx.lineTo(x, top + 1 - capDepth(x, from, to, growth))
    ctx.lineTo(to + 6, top + 2)
    ctx.fill()
  }
}

function snowPainter(flakes: readonly Particle[]): Painter {
  let growth = 0
  return (ctx, { elapsed, wind, tiles }) => {
    growth = growCap(growth, elapsed)
    ctx.fillStyle = '#fff'
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 0.6
    for (const flake of flakes) {
      advanceFlake(flake, elapsed, wind)
      const x = (flake.x + Math.sin(flake.phase) * 0.012) * effectWidth
      const y = (flake.y - 0.01) * effectHeight
      const radius = flakeRadius(flake.depth)
      ctx.globalAlpha = isDrawnFlake(flake.depth) ? starAlpha : flakeAlpha(flake.depth)
      if (isDrawnFlake(flake.depth)) drawStar(ctx, x, y, radius)
      else {
        ctx.beginPath()
        ctx.arc(x, y, radius, 0, fullCircle)
        ctx.fill()
      }
    }
    paintCaps(ctx, tiles, growth)
  }
}

function paintSplash(ctx: CanvasRenderingContext2D, { x, y, phase }: Particle) {
  const growth = y - splashStart
  const ground = 0.93 + (phase / fullCircle) * 0.06
  ctx.beginPath()
  ctx.ellipse(x * effectWidth, ground * effectHeight, 1.5 + growth * 30, 0.5 + growth * 7, 0, 0, fullCircle)
  ctx.stroke()
}

function rainPainter(drops: readonly Particle[]): Painter {
  return (ctx, { elapsed, wind }) => {
    ctx.strokeStyle = 'rgb(200 225 255 / 50%)'
    ctx.lineWidth = 0.6
    for (const drop of drops) {
      advanceRain(drop, elapsed, wind)
      const x = drop.x * effectWidth
      const y = drop.y * effectHeight
      ctx.globalAlpha = 0.18 + drop.depth * 0.5
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x - 1 - wind * 2.5, y + 6 + drop.depth * 12)
      ctx.stroke()
      if (drop.y > splashStart && drop.depth > splashDepth) paintSplash(ctx, drop)
    }
  }
}

function spritePainter(effect: SpriteEffect, particles: readonly Particle[]): Painter {
  const sprites = createSprites(effect)
  return (ctx, { elapsed, seconds, wind }) => {
    for (const particle of particles) {
      if (effect !== 'stars') advanceParticle(particle, effect, elapsed, wind)
      const { size, alpha, rotation, flip } = particleLook(particle, effect, seconds)
      const sky = effect === 'stars' ? starSkyFraction : 1
      const sprite = sprites[particle.variant % sprites.length]
      if (!sprite) continue
      ctx.save()
      ctx.globalAlpha = alpha
      ctx.translate(particle.x * effectWidth, particle.y * sky * effectHeight)
      ctx.rotate(rotation)
      ctx.scale(flip, 1)
      ctx.drawImage(sprite, -size / 2, -size / 2, size, size)
      ctx.restore()
    }
  }
}

export function createPainter(effect: Exclude<Effect, 'none'>, intensity: number): Painter {
  const particles = createParticles(particleCount(intensity))
  if (effect === 'snow') return snowPainter(particles)
  if (effect === 'rain') return rainPainter(particles)
  return spritePainter(effect, particles)
}

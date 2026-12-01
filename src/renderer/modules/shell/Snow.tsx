import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { animateWhileVisible, prefersReducedMotion, snowInSeason, subscribeReducedMotion } from './background-motion'
import { advanceFlake, capDepth, drawStar, flakeAlpha, flakeRadius, growCap, isDrawnFlake, windAt, type Flake } from './snow-model'
import type { Appearance } from '../../../shared/appearance-settings'

const snowWidth = 768
const snowHeight = 480
const snowFps = 30
const flakeCount = 95
const fullCircle = 2 * Math.PI
const tileSelector = '.shell-tile'
const tileRescanSeconds = 0.7
const minTileWidth = 40
const capStep = 7
const capMargin = 12
const capAlpha = 0.93
const starAlpha = 0.8

type Rect = { left: number; right: number; top: number }

function readTiles(canvas: HTMLCanvasElement): Rect[] {
  const frame = canvas.getBoundingClientRect()
  if (!frame.width || !frame.height) return []
  const sx = snowWidth / frame.width
  const sy = snowHeight / frame.height
  return [...document.querySelectorAll(tileSelector)]
    .map((tile) => tile.getBoundingClientRect())
    .filter(({ width, top }) => width > minTileWidth && top > frame.top && top < frame.bottom)
    .map(({ left, right, top }) => ({ left: (left - frame.left) * sx, right: (right - frame.left) * sx, top: (top - frame.top) * sy }))
}

function paintCaps(ctx: CanvasRenderingContext2D, tiles: readonly Rect[], growth: number) {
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

function SnowCanvas() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const flakes: Flake[] = Array.from({ length: flakeCount }, () => ({
      x: Math.random(), y: Math.random(), depth: Math.random(), phase: Math.random() * fullCircle,
    }))
    let seconds = 0
    let scanned = -tileRescanSeconds
    let tiles: Rect[] = []
    let growth = 0
    function paint(elapsed: number) {
      if (!ctx || !canvas) return
      seconds += elapsed
      const wind = windAt(seconds)
      if (seconds - scanned > tileRescanSeconds) {
        scanned = seconds
        tiles = readTiles(canvas)
      }
      growth = growCap(growth, elapsed)
      ctx.clearRect(0, 0, snowWidth, snowHeight)
      ctx.fillStyle = '#fff'
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 0.6
      for (const flake of flakes) {
        advanceFlake(flake, elapsed, wind)
        const x = (flake.x + Math.sin(flake.phase) * 0.012) * snowWidth
        const y = (flake.y - 0.01) * snowHeight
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
      ctx.globalAlpha = 1
    }
    return animateWhileVisible(snowFps, paint)
  }, [])
  return <canvas ref={ref} className="shell-snow" width={snowWidth} height={snowHeight} aria-hidden="true" />
}

export function Snow({ mode }: { mode: NonNullable<Appearance['snow']> }) {
  const [season, setSeason] = useState(() => snowInSeason(new Date()))
  const reduced = useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion)
  useEffect(() => {
    if (mode !== 'auto') return
    let timer: ReturnType<typeof setTimeout>
    function update() {
      clearTimeout(timer)
      const now = new Date()
      setSeason(snowInSeason(now))
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timer = setTimeout(update, midnight.getTime() - now.getTime())
    }
    update()
    document.addEventListener('visibilitychange', update)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [mode])
  if (reduced || mode === 'never' || (mode === 'auto' && !season)) return null
  return <SnowCanvas />
}

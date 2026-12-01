import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Appearance, Effect } from '../../../shared/appearance-settings'
import { getThemeEffect, subscribeTheme } from './app-theme'
import { animateWhileVisible, prefersReducedMotion, snowInSeason, subscribeReducedMotion } from './background-motion'
import { resolveEffect } from './effect-model'
import { createPainter, effectHeight, effectWidth, type TileTop } from './effect-painters'
import { windAt } from './snow-model'

const effectFps = 30
// Les formes restent nettes une fois le canvas étiré à la fenêtre.
const resolution = 1.5
const tileSelector = '.shell-tile'
const tileRescanSeconds = 0.7
const minTileWidth = 40

function readTiles(canvas: HTMLCanvasElement): TileTop[] {
  const frame = canvas.getBoundingClientRect()
  if (!frame.width || !frame.height) return []
  const sx = effectWidth / frame.width
  const sy = effectHeight / frame.height
  return [...document.querySelectorAll(tileSelector)]
    .map((tile) => tile.getBoundingClientRect())
    .filter(({ width, top }) => width > minTileWidth && top > frame.top && top < frame.bottom)
    .map(({ left, right, top }) => ({ left: (left - frame.left) * sx, right: (right - frame.left) * sx, top: (top - frame.top) * sy }))
}

function EffectCanvas({ effect, intensity }: { effect: Exclude<Effect, 'none'>; intensity: number }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const paint = createPainter(effect, intensity)
    const needsTiles = effect === 'snow'
    let seconds = 0
    let scanned = -tileRescanSeconds
    let tiles: TileTop[] = []
    ctx.setTransform(resolution, 0, 0, resolution, 0, 0)
    return animateWhileVisible(effectFps, (elapsed) => {
      seconds += elapsed
      if (needsTiles && seconds - scanned > tileRescanSeconds) {
        scanned = seconds
        tiles = readTiles(canvas)
      }
      ctx.clearRect(0, 0, effectWidth, effectHeight)
      paint(ctx, { elapsed, seconds, wind: windAt(seconds), tiles })
      ctx.globalAlpha = 1
    })
  }, [effect, intensity])
  return (
    <canvas ref={ref} className="shell-effect" data-effect={effect} aria-hidden="true"
      width={effectWidth * resolution} height={effectHeight * resolution} />
  )
}

function useSnowSeason() {
  const [season, setSeason] = useState(() => snowInSeason(new Date()))
  useEffect(() => {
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
  }, [])
  return season
}

export function EffectLayer({ appearance }: { appearance: Required<Appearance> }) {
  const season = useSnowSeason()
  const reduced = useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion)
  const themeEffect = useSyncExternalStore(subscribeTheme, getThemeEffect)
  const effect = resolveEffect(appearance, themeEffect, season)
  if (reduced || effect === 'none') return null
  return <EffectCanvas effect={effect} intensity={appearance.effectIntensity} />
}

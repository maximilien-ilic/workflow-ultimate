import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { animateWhileVisible, prefersReducedMotion, snowInSeason, subscribeReducedMotion } from './background-motion'
import type { Appearance } from '../../../shared/appearance-settings'

const snowWidth = 768
const snowHeight = 480
const snowFps = 30
const flakeCount = 95
const fullCircle = 2 * Math.PI

function SnowCanvas() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    const flakes = Array.from({ length: flakeCount }, () => ({
      x: Math.random(), y: Math.random(), depth: Math.random(), phase: Math.random() * fullCircle,
    }))
    function paint(elapsed: number) {
      if (!ctx) return
      ctx.clearRect(0, 0, snowWidth, snowHeight)
      ctx.fillStyle = '#fff'
      for (const flake of flakes) {
        flake.y = (flake.y + (0.018 + flake.depth * 0.04) * elapsed) % 1.02
        flake.phase += elapsed * 0.7
        ctx.globalAlpha = 0.25 + flake.depth * 0.45
        ctx.beginPath()
        ctx.arc(
          (flake.x + Math.sin(flake.phase) * 0.012) * snowWidth,
          (flake.y - 0.01) * snowHeight,
          0.45 + flake.depth ** 2 * 1.25, 0, fullCircle,
        )
        ctx.fill()
      }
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

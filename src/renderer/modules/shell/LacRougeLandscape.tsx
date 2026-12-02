import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { Background } from '../../../shared/appearance-settings'
import { getThemeColors, subscribeTheme } from './app-theme'
import { paintBackground } from './background'
import { animateWhileVisible, prefersReducedMotion, subscribeReducedMotion } from './background-motion'

const groundFps = 10
const stillBackgrounds: readonly Background[] = ['derive', 'brume', 'flou', 'phosphore']
const groundSize = { width: 256, height: 160 }
// Les lignes du sol de « Horizon néon » resteraient floues sur un petit canvas étiré.
const horizonSize = { width: 1280, height: 800 }
const previewSize = { width: groundSize.width / 2, height: groundSize.height / 2 }
const textureSize = 128

export function BackgroundCanvas({ kind, live = false, preview = false }: {
  kind: Background
  live?: boolean
  preview?: boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const reduced = useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion)
  useEffect(() => {
    const ctx = ref.current?.getContext('2d', { alpha: false })
    if (!ctx) return
    let phase = 0
    const paint = () => paintBackground(ctx, getThemeColors(), kind, phase)
    paint()
    const unsubscribe = subscribeTheme(paint)
    const stop = live && !reduced && !stillBackgrounds.includes(kind)
      ? animateWhileVisible(groundFps, (elapsed) => { phase += elapsed; paint() })
      : undefined
    return () => { unsubscribe(); stop?.() }
  }, [kind, live, reduced])
  const { width, height } = preview ? previewSize : kind === 'horizon' ? horizonSize : groundSize
  return (
    <canvas ref={ref} width={width} height={height} data-background={kind}
      className={preview ? 'background-preview' : 'shell-landscape'} aria-hidden="true" />
  )
}

export function BackgroundGrain() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let observer: ResizeObserver | undefined
    // Le grain est décoratif, il peut attendre que la fenêtre ait affiché le fond.
    const idle = requestIdleCallback(() => {
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const texture = new OffscreenCanvas(textureSize, textureSize)
      const grain = texture.getContext('2d')
      if (!grain) return
      const pixels = grain.createImageData(textureSize, textureSize)
      for (let i = 0; i < pixels.data.length; i += 4) {
        const gray = Math.random() < 0.5 ? 0 : 255
        pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = gray
        pixels.data[i + 3] = 6
      }
      grain.putImageData(pixels, 0, 0)
      const pattern = ctx.createPattern(texture, 'repeat')
      if (!pattern) return
      observer = new ResizeObserver(() => {
        canvas.width = canvas.clientWidth
        canvas.height = canvas.clientHeight
        ctx.fillStyle = pattern
        ctx.fillRect(0, 0, canvas.width, canvas.height)
      })
      observer.observe(canvas)
    })
    return () => {
      cancelIdleCallback(idle)
      observer?.disconnect()
    }
  }, [])
  return <canvas ref={ref} className="shell-grain" aria-hidden="true" />
}

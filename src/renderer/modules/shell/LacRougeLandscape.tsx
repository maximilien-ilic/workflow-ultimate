import { useEffect, useRef } from 'react'
import { getThemeColors, subscribeTheme } from './app-theme'
import type { ThemeColors } from './theme'

const sceneWidth = 1000
const sceneHeight = 700
const trees = [
  { x: 95, scale: 1.06 },
  { x: 211, scale: -0.70 },
  { x: 475, scale: 1.20 },
  { x: 559, scale: -0.84 },
  { x: 738, scale: 0.68 },
  { x: 892, scale: -1.08 },
]

const branches = [
  [0, 0, 10, -52, -3, -103, 8],
  [-3, -103, -11, -135, -39, -154, 4],
  [-3, -96, 11, -135, 39, -160, 3.5],
  [2, -70, 24, -93, 53, -108, 2.8],
  [-10, -121, -8, -154, -19, -177, 2],
  [-21, -139, -42, -139, -63, -155, 1.6],
  [-35, -151, -40, -166, -52, -171, 1.1],
  [-48, -146, -56, -163, -67, -168, 0.8],
  [-29, -145, -45, -138, -61, -141, 0.7],
  [13, -124, 17, -148, 9, -166, 1.2],
  [24, -144, 31, -167, 28, -183, 1.2],
  [34, -155, 48, -159, 55, -172, 0.9],
  [43, -158, 52, -155, 63, -160, 0.7],
  [29, -166, 33, -179, 42, -188, 0.65],
  [26, -91, 34, -105, 33, -121, 1.4],
  [40, -101, 53, -100, 65, -107, 0.9],
  [47, -104, 51, -115, 66, -120, 0.8],
  [-10, -150, -24, -160, -29, -174, 0.8],
  [-15, -169, -10, -185, -14, -193, 0.6],
] as const

function shore(x: number) {
  return 521 + 7 * Math.sin(x / 82) + 4 * Math.sin(x / 29)
}

function drawTree(ctx: CanvasRenderingContext2D, x: number, scale: number, reflection: boolean) {
  const size = Math.abs(scale)
  ctx.save()
  ctx.translate(x, shore(x) - (reflection ? 0 : 2))
  ctx.scale(scale, reflection ? -0.54 * size : size)
  ctx.lineCap = 'round'
  for (const [fromX, fromY, controlX, controlY, toX, toY, width] of branches) {
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.moveTo(fromX, fromY)
    ctx.quadraticCurveTo(controlX, controlY, toX, toY)
    ctx.stroke()
  }
  ctx.restore()
}

function draw(ctx: CanvasRenderingContext2D, colors: ThemeColors) {
  const sky = ctx.createLinearGradient(0, 0, 0, 490)
  sky.addColorStop(0, colors['sky-top'])
  sky.addColorStop(1, colors['sky-low'])
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, sceneWidth, sceneHeight)

  ctx.fillStyle = colors.ridge
  ctx.beginPath()
  ctx.moveTo(0, 382)
  ctx.bezierCurveTo(205, 329, 309, 408, 477, 418)
  ctx.bezierCurveTo(668, 429, 780, 340, 1000, 382)
  ctx.lineTo(sceneWidth, sceneHeight)
  ctx.lineTo(0, sceneHeight)
  ctx.fill()

  ctx.fillStyle = colors.salt
  ctx.fillRect(0, 420, sceneWidth, sceneHeight - 420)

  ctx.save()
  ctx.beginPath()
  ctx.moveTo(0, shore(0))
  for (let x = 5; x <= sceneWidth; x += 5) ctx.lineTo(x, shore(x))
  ctx.lineTo(sceneWidth, sceneHeight)
  ctx.lineTo(0, sceneHeight)
  ctx.closePath()
  ctx.clip()

  const lake = ctx.createLinearGradient(0, 510, 0, sceneHeight)
  lake.addColorStop(0, colors.lake)
  lake.addColorStop(1, colors['lake-deep'])
  ctx.fillStyle = lake
  ctx.fillRect(0, 0, sceneWidth, sceneHeight)

  ctx.globalAlpha = 0.18
  ctx.strokeStyle = colors.tree
  for (const { x, scale } of trees) drawTree(ctx, x, scale, true)
  ctx.restore()

  ctx.strokeStyle = colors.tree
  for (const { x, scale } of trees) drawTree(ctx, x, scale, false)
}

export function LacRougeLandscape() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    let previous = ''

    const paint = () => {
      const ratio = window.devicePixelRatio
      const width = Math.round(canvas.clientWidth * ratio)
      const height = Math.round(canvas.clientHeight * ratio)
      const colors = getThemeColors()
      const key = [width, height, colors['sky-top'], colors['sky-low'], colors.ridge,
        colors.salt, colors.lake, colors['lake-deep'], colors.tree].join(' ')
      if (!width || !height || key === previous) return
      previous = key
      canvas.width = width
      canvas.height = height
      ctx.setTransform(width / sceneWidth, 0, 0, height / sceneHeight, 0, 0)
      draw(ctx, colors)
    }

    const observer = new ResizeObserver(paint)
    observer.observe(canvas, { box: 'device-pixel-content-box' })
    const unsubscribe = subscribeTheme(paint)
    paint()
    return () => {
      observer.disconnect()
      unsubscribe()
    }
  }, [])
  return <canvas ref={ref} className="shell-landscape" aria-hidden="true" />
}

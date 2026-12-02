const fullCircle = 2 * Math.PI
const capReach = 26
const capSeconds = 45
const flakeArms = 6

export type Flake = { x: number; y: number; depth: number; phase: number }

// Rafale lente et douce, entre -1 et 1.
export const windAt = (seconds: number) => Math.sin(seconds * 0.23) * 0.6 + Math.sin(seconds * 0.71 + 1) * 0.4

export function advanceFlake(flake: Flake, elapsed: number, wind: number) {
  flake.y = (flake.y + (0.018 + flake.depth * 0.04) * elapsed) % 1.02
  flake.x = (flake.x + wind * (0.004 + flake.depth * 0.012) * elapsed + 1) % 1
  flake.phase += elapsed * 0.7
}

// Les flocons proches sont plus gros, plus nets et dessinés en étoile.
export const flakeRadius = (depth: number) => 0.45 + depth ** 2 * 1.6
export const flakeAlpha = (depth: number) => 0.25 + depth * 0.5
export const isDrawnFlake = (depth: number) => depth > 0.82

export function drawStar(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  ctx.beginPath()
  for (let arm = 0; arm < flakeArms; arm++) {
    const angle = (arm / flakeArms) * fullCircle
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(angle) * radius * 2.4, y + Math.sin(angle) * radius * 2.4)
  }
  ctx.stroke()
}

// Épaisseur de la neige posée sur le haut d'une tuile, en pixels : nulle aux bords, irrégulière au milieu.
export function capDepth(x: number, left: number, right: number, growth: number) {
  const edge = Math.min(1, (x - left) / capReach, (right - x) / capReach)
  return growth * Math.max(0, edge) * (3.2 + Math.sin(x * 0.043 + left) * 1.6 + Math.sin(x * 0.017 + 2) * 1.9)
}

export const growCap = (growth: number, elapsed: number) => Math.min(1, growth + elapsed / capSeconds)

export type TileRect = { left: number; right: number; top: number; width: number }
export type Box = { left: number; right: number; top: number; bottom: number; width: number; height: number }

// Convertit en coordonnées du canevas les tuiles visibles dans son cadre.
export function tilesInFrame(frame: Box, tiles: readonly TileRect[], canvasWidth: number, canvasHeight: number, minWidth: number) {
  if (!frame.width || !frame.height) return []
  const sx = canvasWidth / frame.width
  const sy = canvasHeight / frame.height
  return tiles
    .filter(({ width, top, left, right }) => width > minWidth && top > frame.top && top < frame.bottom &&
      right > frame.left && left < frame.right)
    .map(({ left, right, top }) => ({ left: (left - frame.left) * sx, right: (right - frame.left) * sx, top: (top - frame.top) * sy }))
}

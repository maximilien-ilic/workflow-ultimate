import { polar, type Place, type Point } from './placement'

const pathRadius = 8
const maxArcStep = 0.16
const rowCapacity = 4
const frontClearance = 3
const rowDepth = 2.4

export function agentSpot(place: Place, index: number, count: number) {
  const row = Math.floor(index / rowCapacity)
  const column = index % rowCapacity
  const columns = Math.min(rowCapacity, count - row * rowCapacity)
  const rows = Math.ceil(count / rowCapacity)
  const depth = Math.min(rowDepth, Math.hypot(place.x, place.z) - frontClearance - pathRadius - 0.6)
  const spacing = Math.min(1.35, depth / Math.max(1, rows - 1))
  const offset = (column - (columns - 1) / 2) * 1.35
  const forward = polar(place.angle, frontClearance + row * spacing)
  return {
    x: place.x - forward.x - offset * Math.sin(place.angle),
    z: place.z - forward.z + offset * Math.cos(place.angle),
    scale: Math.min(1, spacing / 1.35),
  }
}

export function angleDelta(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle))
}

export function planRoute(from: Point, to: Point): Point[] {
  const start = Math.atan2(from.z, from.x)
  const delta = angleDelta(Math.atan2(to.z, to.x) - start)
  if (Math.abs(delta) <= maxArcStep) return [to]
  const steps = Math.ceil(Math.abs(delta) / maxArcStep)
  return [
    ...Array.from({ length: steps + 1 }, (_, index) => polar(start + (delta * index) / steps, pathRadius)),
    to,
  ]
}

export function walkRoute(start: Point, points: readonly Point[], next: number, remaining: number) {
  let { x, z } = start
  let heading = 0
  while (next < points.length && remaining > 0) {
    const point = points[next]!
    const dx = point.x - x
    const dz = point.z - z
    const distance = Math.hypot(dx, dz)
    if (distance > 0) heading = Math.atan2(dx, dz)
    if (distance > remaining) {
      const fraction = remaining / distance
      return { x: x + dx * fraction, z: z + dz * fraction, next, heading }
    }
    x = point.x
    z = point.z
    remaining -= distance
    next++
  }
  return { x, z, next, heading }
}

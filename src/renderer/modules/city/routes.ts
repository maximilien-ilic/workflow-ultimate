import { cityHome, citySceneScale, polar, type Place, type Point } from './placement'

const pathRadius = 8
const maxArcStep = 0.16
const buildingFootprint = 3.2
const fullTurn = 2 * Math.PI
const rowCapacity = 4
const frontClearance = 3.6
const rowDepth = 2.4
const columnSpacing = 2.4

export function agentSpot(place: Place, index: number, count: number) {
  const row = Math.floor(index / rowCapacity)
  const column = index % rowCapacity
  const columns = Math.min(rowCapacity, count - row * rowCapacity)
  const rows = Math.ceil(count / rowCapacity)
  const radius = Math.hypot(place.x, place.z)
  const cameraRange = cityHome.distance * Math.cos(cityHome.pitch) * citySceneScale(radius)
  const camera = polar(Math.PI / 2 - cityHome.yaw, cameraRange)
  const facing = Math.atan2(camera.z - place.z, camera.x - place.x)
  const depth = Math.min(rowDepth, radius - frontClearance - pathRadius - 0.4)
  const spacing = rows > 1 ? Math.min(columnSpacing, depth / (rows - 1)) : columnSpacing
  const offset = (column - (columns - 1) / 2) * columnSpacing
  const forward = polar(facing, frontClearance + row * spacing)
  const sideways = polar(facing + Math.PI / 2, offset)
  return {
    x: place.x + forward.x + sideways.x,
    z: place.z + forward.z + sideways.z,
    scale: Math.min(1, spacing / columnSpacing),
  }
}

export function angleDelta(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle))
}

const bearing = ({ x, z }: Point) => Math.atan2(z, x)

function arc(start: number, delta: number, radius: number): Point[] {
  const steps = Math.max(1, Math.ceil(Math.abs(delta) / maxArcStep))
  return Array.from({ length: steps + 1 }, (_, index) => polar(start + (delta * index) / steps, radius))
}

function crossesBuilding(from: Point, to: Point, building: Place): boolean {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const lengthSquared = dx * dx + dz * dz
  if (lengthSquared === 0) return false
  const projection = ((building.x - from.x) * dx + (building.z - from.z) * dz) / lengthSquared
  const fraction = Math.max(0, Math.min(1, projection))
  return Math.hypot(from.x + fraction * dx - building.x, from.z + fraction * dz - building.z) < buildingFootprint
}

function gapOffset(angle: number, buildings: readonly Place[]): number {
  let before = -fullTurn
  let after = fullTurn
  for (const building of buildings) {
    const forward = (building.angle - angle + fullTurn) % fullTurn
    before = Math.max(before, forward - fullTurn)
    after = Math.min(after, forward)
  }
  return (before + after) / 2
}

function pathApproach(point: Point, buildings: readonly Place[]): { angle: number; detour: Point[] } {
  const angle = bearing(point)
  const entry = polar(angle, pathRadius)
  const obstacle = buildings.find((building) => crossesBuilding(point, entry, building))
  if (!obstacle) return { angle, detour: [] }
  const radius = Math.hypot(point.x, point.z)
  const buildingRadius = Math.hypot(obstacle.x, obstacle.z)
  if (radius <= buildingRadius) return { angle, detour: [] }
  // shortcut: le passage suppose une largeur libre à mi-angle, utiliser les empreintes orientées si les bâtiments s’élargissent.
  const offset = gapOffset(angle, buildings)
  return {
    angle: angle + offset,
    detour: arc(angle, offset, Math.max(radius, buildingRadius + frontClearance)),
  }
}

export function planRoute(from: Point, to: Point, buildings: readonly Place[]): Point[] {
  const directDelta = angleDelta(bearing(to) - bearing(from))
  if (Math.abs(directDelta) <= maxArcStep && !buildings.some((building) => crossesBuilding(from, to, building))) {
    return [to]
  }
  const departure = pathApproach(from, buildings)
  const arrival = pathApproach(to, buildings)
  const delta = angleDelta(arrival.angle - departure.angle)
  return [
    ...departure.detour,
    ...arc(departure.angle, delta, pathRadius),
    ...arrival.detour.reverse(),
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

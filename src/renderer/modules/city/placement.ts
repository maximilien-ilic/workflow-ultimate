import type { AgentState } from '../../../shared/ipc'

export const species = ['renard', 'héron', 'loutre', 'ours', 'hibou'] as const
export type Species = (typeof species)[number]

export type Point = { x: number; z: number }
export type Place = Point & { angle: number }
export type Landmark = 'square' | 'inn' | 'port' | 'lighthouse' | 'observatory'

const baseRadius = 13.6
const islandMargin = 7
export const cityHome = { yaw: 0.78, pitch: 0.56, distance: 40 }

export function citySceneScale(radius: number): number {
  return (radius + islandMargin) / (baseRadius + islandMargin)
}
const buildingClearance = 6
const quarter = Math.PI / 4
const siteAngles = [quarter, -quarter, -3 * quarter]
const landmarkAngles: Record<Landmark, number> = {
  square: 2 * quarter,
  inn: 3 * quarter,
  port: 4 * quarter,
  lighthouse: -2 * quarter,
  observatory: 0,
}

export function speciesFor(sessionId: string): Species {
  let hash = 2166136261
  for (const character of sessionId) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619)
  return species[(hash >>> 0) % species.length]!
}

export function polar(angle: number, radius: number): Point {
  return { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius }
}

function place(angle: number, radius: number): Place {
  return { angle, ...polar(angle, radius) }
}

export function layoutCity(paths: readonly string[]) {
  const worktrees = [...new Set(paths)].sort()
  const sectorSize = Math.ceil(worktrees.length / siteAngles.length)
  const halfGap = quarter / (sectorSize + 1)
  const radius = Math.max(baseRadius, buildingClearance / (2 * Math.sin(halfGap)))
  const sites = new Map(
    worktrees.map((path, index) => {
      const sector = index % siteAngles.length
      const count = Math.ceil((worktrees.length - sector) / siteAngles.length)
      const slot = Math.floor(index / siteAngles.length)
      const angle = siteAngles[sector]! + quarter * ((2 * (slot + 1)) / (count + 1) - 1)
      return [path, place(angle, radius)] as const
    }),
  )
  const landmarks = {
    square: place(landmarkAngles.square, radius),
    inn: place(landmarkAngles.inn, radius),
    port: place(landmarkAngles.port, radius),
    lighthouse: place(landmarkAngles.lighthouse, radius),
    observatory: place(landmarkAngles.observatory, radius),
  }
  return { radius, sites, landmarks }
}

export type CityLayout = ReturnType<typeof layoutCity>

export function destination(layout: CityLayout, state: AgentState, cwd: string): Place {
  if (state === 'done') return layout.landmarks.inn
  if (state === 'waiting') return layout.landmarks.square
  return layout.sites.get(cwd) ?? layout.landmarks.square
}

import type * as THREE from 'three'
import type { CityData } from '../city-data'
import { buildTerrain } from '../terrain'
import { disposeGeometries, group } from '../geometry'
import type { Place, CityLayout, Landmark } from '../placement'
import { buildConstruction } from './construction'
import { buildInn } from './inn'
import { buildLighthouse } from './lighthouse'
import { buildObservatory } from './observatory'
import { buildPort } from './port'
import { buildSquare } from './square'
import type { TownKit } from './town-kit'

function at(parent: THREE.Group, place: Place) {
  const building = group(parent, place.x, 0, place.z)
  building.rotation.y = -place.angle - Math.PI / 2
  return building
}

export function buildTown(scene: THREE.Scene, layout: CityLayout, kit: TownKit) {
  const root = group(scene)
  const { landmarks } = layout
  buildTerrain(root, layout.radius, kit)
  buildSquare(at(root, landmarks.square), kit)
  buildInn(at(root, landmarks.inn), kit)
  const observatory = buildObservatory(at(root, landmarks.observatory), kit)
  const lighthouse = buildLighthouse(at(root, landmarks.lighthouse), kit)
  const updatePort = buildPort(at(root, landmarks.port), kit)
  const sites = new Map(
    [...layout.sites].map(([path, place]) => [path, buildConstruction(at(root, place), kit)]),
  )
  let cranes: ReturnType<typeof buildConstruction>[] = []
  let open = false
  let merged = false
  let testing = false
  let reviewing = false

  return {
    update({ agents, worktrees }: CityData, places: ReadonlyMap<string, Landmark>) {
      const activeBuildings = new Set(places.values())
      testing = activeBuildings.has('observatory')
      reviewing = activeBuildings.has('lighthouse')
      const activePaths = new Set(
        agents
          .filter(({ session }) => session.state === 'working' && !places.has(session.id))
          .map(({ session }) => session.cwd),
      )
      open = worktrees.some(({ pullRequest }) => pullRequest === 'open')
      merged = worktrees.some(({ pullRequest }) => pullRequest === 'merged')
      cranes = []
      for (const worktree of worktrees) {
        const site = sites.get(worktree.path)!
        const working = activePaths.has(worktree.path)
        site.update(working, worktree.pullRequest === 'merged')
        if (working) cranes.push(site)
      }
    },
    pose(time: number) {
      observatory.pose(testing, time)
      lighthouse.update(open, reviewing, time)
      updatePort(merged, time)
      for (const crane of cranes) crane.swingCrane(time)
    },
    moves: () => testing || reviewing || merged || cranes.length > 0,
    dispose() {
      root.removeFromParent()
      disposeGeometries(root)
      lighthouse.dispose()
      observatory.dispose()
    },
  }
}

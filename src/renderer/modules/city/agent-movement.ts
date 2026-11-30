import type * as THREE from 'three'
import type { AgentSession, AgentState } from '../../../shared/ipc'
import type { CityAgent } from './city-data'
import { createMascots, poseMascot, type Mascot } from './mascots/mascot'
import { destination, speciesFor, type CityLayout, type Landmark, type Place, type Point } from './placement'
import { agentSpot, angleDelta, planRoute, walkRoute } from './routes'

type Spot = ReturnType<typeof agentSpot>
type Walker = {
  mascot: Mascot
  place: Place
  goal: Spot
  route: Point[]
  next: number
  state: AgentState
  phase: number
}

const walkingSpeed = 3.4
const turningSpeed = 9

function facing(from: Point, to: Point) {
  return Math.atan2(to.x - from.x, to.z - from.z)
}

function snap(walker: Walker) {
  const { root } = walker.mascot
  root.position.set(walker.goal.x, 0, walker.goal.z)
  root.rotation.y = facing(root.position, walker.place) + Math.PI
  walker.route = []
  walker.next = 0
}

function move(walker: Walker, dt: number, still: boolean) {
  const { root } = walker.mascot
  const moving = walker.next < walker.route.length
  let heading: number | undefined
  if (moving) {
    const step = walkRoute(root.position, walker.route, walker.next, dt * walkingSpeed)
    walker.next = step.next
    root.position.set(step.x, 0, step.z)
    if (walker.next < walker.route.length) heading = step.heading
  }
  const bearing = heading ?? facing(root.position, walker.place) + Math.PI
  root.rotation.y += angleDelta(bearing - root.rotation.y) * Math.min(1, dt * turningSpeed)
  walker.phase += dt
  poseMascot(walker.mascot, walker.phase, walker.state, moving, still)
}

function assignSpots(
  agents: readonly CityAgent[],
  layout: CityLayout,
  places: ReadonlyMap<string, Landmark>,
) {
  const byPlace = new Map<Place, AgentSession[]>()
  for (const { session } of agents) {
    const landmark = places.get(session.id)
    const place = landmark ? layout.landmarks[landmark] : destination(layout, session.state, session.cwd)
    if (!byPlace.has(place)) byPlace.set(place, [])
    byPlace.get(place)!.push(session)
  }
  return [...byPlace].flatMap(([place, sessions]) =>
    sessions
      .toSorted((a, b) => a.id.localeCompare(b.id))
      .map((session, index) => ({
        session,
        place,
        goal: agentSpot(place, index, sessions.length),
      })),
  )
}

export function createWalkers(mascots: ReturnType<typeof createMascots>, scene: THREE.Scene) {
  const walkers = new Map<string, Walker>()

  return {
    update(agents: readonly CityAgent[], layout: CityLayout, places: ReadonlyMap<string, Landmark>, still: boolean) {
      const ids = new Set(agents.map(({ session }) => session.id))
      const buildings = [...layout.sites.values(), ...Object.values(layout.landmarks)]
      for (const [id, walker] of walkers) {
        if (ids.has(id)) continue
        walker.mascot.root.removeFromParent()
        walkers.delete(id)
      }

      for (const [index, { session, place, goal }] of assignSpots(agents, layout, places).entries()) {
        const walker = walkers.get(session.id)
        if (!walker) {
          const mascot = mascots.build(speciesFor(session.id), session.agent)
          mascot.root.userData.sessionId = session.id
          mascot.root.scale.setScalar(goal.scale)
          scene.add(mascot.root)
          const added = { mascot, place, goal, route: [], next: 0, state: session.state, phase: index * 1.7 }
          snap(added)
          poseMascot(mascot, added.phase, added.state, false, still)
          walkers.set(session.id, added)
          continue
        }
        walker.state = session.state
        walker.place = place
        const changed = walker.goal.x !== goal.x || walker.goal.z !== goal.z
        walker.goal = goal
        walker.mascot.root.scale.setScalar(goal.scale)
        if (changed && still) snap(walker)
        if (changed && !still) {
          walker.route = planRoute(walker.mascot.root.position, goal, buildings)
          walker.next = 0
        }
        if (still) poseMascot(walker.mascot, walker.phase, walker.state, false, true)
      }
    },
    pose(dt: number, still: boolean) {
      for (const walker of walkers.values()) move(walker, dt, still)
    },
    settle() {
      for (const walker of walkers.values()) {
        snap(walker)
        poseMascot(walker.mascot, walker.phase, walker.state, false, true)
      }
    },
    forEach(visitor: (id: string, mascot: Mascot) => void) {
      for (const [id, { mascot }] of walkers) visitor(id, mascot)
    },
    get size() {
      return walkers.size
    },
  }
}

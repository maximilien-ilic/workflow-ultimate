import { describe, expect, it } from 'vitest'
import { layoutCity, type Point } from './placement'
import { agentSpot, planRoute, walkRoute } from './routes'

function distanceToSegment(point: Point, from: Point, to: Point) {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const lengthSquared = dx * dx + dz * dz
  const projection = lengthSquared === 0 ? 0 : ((point.x - from.x) * dx + (point.z - from.z) * dz) / lengthSquared
  const fraction = Math.max(0, Math.min(1, projection))
  return Math.hypot(from.x + fraction * dx - point.x, from.z + fraction * dz - point.z)
}

describe('trajets autour du lac', () => {
  it('rejoint une place voisine sans détour par les pavés', () => {
    const to = { x: 11.2, z: 0 }
    expect(planRoute({ x: 11, z: 0.8 }, to, [])).toEqual([to])
  })

  it('prend le petit arc en franchissant la coupure des angles', () => {
    const from = { x: -11, z: 1 }
    const to = { x: -11, z: -1 }
    const route = planRoute(from, to, [])
    expect(route.at(-1)).toEqual(to)
    expect(route.every(({ x }) => x < -7)).toBe(true)
  })

  it('garde chaque segment hors du lac même entre des points diamétralement opposés', () => {
    const from = { x: 10, z: 0 }
    const route = planRoute(from, { x: -10, z: 0 }, [])
    for (const [index, point] of route.entries()) {
      const previous = route[index - 1] ?? from
      for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
        const x = previous.x + (point.x - previous.x) * fraction
        const z = previous.z + (point.z - previous.z) * fraction
        expect(Math.hypot(x, z)).toBeGreaterThan(6.7)
      }
    }
  })

  it('répartit les mascottes d’une même destination sans les superposer', () => {
    const { square } = layoutCity([]).landmarks
    const spots = Array.from({ length: 30 }, (_, index) => agentSpot(square, index, 30))
    expect(new Set(spots.map(({ x, z }) => `${x}:${z}`)).size).toBe(30)
    expect(spots.every(({ x, z }) => Math.hypot(x, z) > 8)).toBe(true)
  })

  it('place les agents du chantier proche devant le bâtiment dans la vue initiale', () => {
    const worktree = layoutCity(['chantier']).sites.get('chantier')!
    const a = agentSpot(worktree, 0, 2)
    const b = agentSpot(worktree, 1, 2)
    // Le premier chantier et la caméra partagent la diagonale x/z de départ.
    for (const spot of [a, b]) {
      expect(spot.x + spot.z).toBeGreaterThan(worktree.x + worktree.z)
    }
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(2)
  })

  it.each(['aller', 'retour'])('contourne le premier chantier entre le chantier et la place (%s)', (direction) => {
    const layout = layoutCity(['chantier'])
    const site = layout.sites.get('chantier')!
    const siteSpot = agentSpot(site, 0, 1)
    const squareSpot = agentSpot(layout.landmarks.square, 0, 1)
    const [from, to] = direction === 'aller' ? [siteSpot, squareSpot] : [squareSpot, siteSpot]
    const route = planRoute(from, to, [site, ...Object.values(layout.landmarks)])
    expect(route.at(-1)).toEqual(to)
    for (const [index, point] of route.entries()) {
      // L’emprise inclut le socle de la grue, décalé par rapport au bâtiment.
      expect(distanceToSegment(site, route[index - 1] ?? from, point)).toBeGreaterThan(3.2)
    }
  })

  it('consomme la distance restante au passage d’un point intermédiaire', () => {
    const points = [
      { x: 1, z: 0 },
      { x: 1, z: 3 },
    ]
    const from = { x: 0, z: 0 }
    expect(walkRoute(from, points, 0, 2)).toMatchObject({ x: 1, z: 1, next: 1 })
    expect(walkRoute(from, points, 0, 9)).toMatchObject({ x: 1, z: 3, next: 2 })
    expect(points).toEqual([
      { x: 1, z: 0 },
      { x: 1, z: 3 },
    ])
  })
})

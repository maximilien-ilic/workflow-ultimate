import type * as THREE from 'three'
import { box, cyl, group, lathe, mesh, rbox, tor } from '../geometry'
import type { TownKit } from './town-kit'

export function buildPort(g: THREE.Group, kit: TownKit) {
  const { wall, roof, trim, deep, raised, green, wood, woodDark } = kit.colors
  const { bake, win, door, lamp, crate, barrel, gable } = kit
  const s = group(g)
  for (let i = 0; i < 22; i++)
    mesh(
      rbox(2.2, 0.12, 0.36, 0.04),
      i % 3 ? wood : woodDark,
      s,
      -0.2 + Math.sin(i * 7) * 0.04,
      0.04,
      0.6 - i * 0.4,
      true,
    )
  for (const z of [-1, -3.4, -5.8, -7.8])
    for (const x of [-1.4, 1]) {
      mesh(cyl(0.14, 0.16, 2, 10), woodDark, s, x, -0.3, z)
      mesh(cyl(0.17, 0.17, 0.12, 10), raised, s, x, 0.72, z)
    }
  for (const [x, y, z, m, w] of [
    [-2.7, 0, 0.2, roof, 1.5],
    [-2.7, 0.92, 0.2, trim, 1.5],
    [-2.6, 0, -1.5, wall, 1.7],
  ] as const) {
    const c = group(s, x, y, z)
    mesh(rbox(w, 0.9, 1.2, 0.05), m, c)
    for (let i = -4; i <= 4; i++) mesh(box(0.05, 0.74, 1.26), deep, c, (i * w) / 9.6, 0.45, 0, true)
  }
  crate(s, 2.2, 0, 0.4, 0.7)
  crate(s, 2.9, 0, 0.1, 0.55, raised)
  crate(s, 2.4, 0.7, 0.35, 0.45)
  barrel(s, 2.2, -0.7)
  barrel(s, 2.8, -1)
  lamp(s, -1.4, 0.9)
  const h = group(s, 2.8, 0, -2.8)
  mesh(rbox(1.9, 1.3, 1.7, 0.12), raised, h)
  gable(h, 2.2, 2.1, 0.8, 1.3, trim)
  door(h, 0, 0.87, 0.5, 0.85, roof)
  win(h, 0.65, 0.8, 0.86, 0.3, 0.36)
  bake(s)
  const b = group(g, -3.3, -0.45, -6.4),
    hull = mesh(
      lathe(
        [
          [0.001, -0.5],
          [0.5, -0.42],
          [0.82, 0],
          [0.9, 0.42],
        ],
        24,
      ),
      roof,
      b,
    )
  hull.scale.z = 2
  const rail = mesh(tor(0.9, 0.07), wall, b, 0, 0.42, 0)
  rail.rotation.x = Math.PI / 2
  rail.scale.y = 2
  const dk = mesh(cyl(0.84, 0.84, 0.06, 24), wood, b, 0, 0.34, 0, true)
  dk.scale.z = 2
  mesh(rbox(0.8, 0.6, 0.9, 0.1), wall, b, 0, 0.36, -0.7)
  mesh(rbox(0.95, 0.1, 1.05, 0.1), trim, b, 0, 0.94, -0.7)
  win(b, 0, 0.7, -0.25, 0.3, 0.26)
  mesh(cyl(0.06, 0.07, 3.6, 10), woodDark, b, 0, 2, 0.35)
  for (let i = 0; i < 5; i++) {
    const w = 1.7 - i * 0.3
    mesh(box(0.05, 0.5, w), i % 2 ? roof : wall, b, 0, 1.2 + i * 0.5, 0.42 + w / 2)
  }
  mesh(box(0.04, 0.26, 0.5), green, b, 0, 3.75, 0.1)
  bake(b)
  b.rotation.y = 0.25
  return (active: boolean, time: number) => {
    b.position.y = -0.45 + (active ? Math.sin(time * 1.3) * 0.08 : 0)
    b.rotation.z = active ? Math.sin(time * 1.1) * 0.05 : 0
  }
}

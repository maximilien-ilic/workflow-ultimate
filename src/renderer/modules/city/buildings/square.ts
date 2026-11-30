import type * as THREE from 'three'
import { ball, box, cyl, group, lathe, mesh, rbox, tor, turn } from '../geometry'
import type { TownKit } from './town-kit'

export function buildSquare(g: THREE.Group, kit: TownKit) {
  const { lake, wall, trim, raised, lit, path, woodDark, stone, gold } = kit.colors
  const { bake, lamp, bench } = kit
  const s = group(g)
  mesh(cyl(2.9, 3.05, 0.16, 36), stone, s, 0, 0.08)
  for (let r = 0; r < 2; r++)
    for (let i = 0; i < 18; i++) {
      const t = ((i + r * 0.5) / 18) * 6.283,
        d = 2.0 + r * 0.58
      mesh(
        rbox(0.5 + r * 0.16, 0.07, 0.44, 0.08),
        i % 3 ? raised : path,
        s,
        Math.sin(t) * d,
        0.14,
        Math.cos(t) * d,
        true,
      ).rotation.y = t
    }
  mesh(
    lathe(
      [
        [1.4, 0],
        [1.48, 0.2],
        [1.42, 0.5],
        [1.2, 0.52],
      ],
      30,
    ),
    trim,
    s,
    0,
    0.16,
  )
  mesh(cyl(1.26, 1.26, 0.1, 30), lake, s, 0, 0.5, 0, true)
  mesh(
    lathe(
      [
        [0.32, 0],
        [0.2, 0.5],
        [0.22, 0.9],
        [0.8, 1.15],
        [0.84, 1.25],
      ],
      26,
    ),
    wall,
    s,
    0,
    0.4,
  )
  mesh(cyl(0.74, 0.74, 0.06, 26), lake, s, 0, 1.56, 0, true)
  mesh(
    lathe(
      [
        [0.14, 0],
        [0.1, 0.4],
        [0.36, 0.56],
        [0.38, 0.62],
      ],
      20,
    ),
    wall,
    s,
    0,
    1.55,
  )
  mesh(ball(0.17), gold, s, 0, 2.3, 0)
  bench(s, -2.35, 0.5, 1.9)
  bench(s, 2.35, 0.5, -1.9)
  for (const k of [-1, 1]) lamp(s, k * 2.1, -1.6)
  const b = group(s, 0, 0, -2.5)
  mesh(cyl(0.07, 0.09, 2.6, 10), woodDark, b, 0, 1.3, 0)
  mesh(rbox(1.5, 1, 0.14, 0.2), lit, b, 0, 2.3, 0.02)
  turn(mesh(tor(0.17, 0.05, 4.1), woodDark, b, 0, 2.93, 0.16, true), 0, 0, -0.9)
  mesh(box(0.09, 0.16, 0.06), woodDark, b, 0.02, 2.68, 0.16, true)
  mesh(ball(0.06, 8), woodDark, b, 0.02, 2.5, 0.16, true)
  bake(s)
}

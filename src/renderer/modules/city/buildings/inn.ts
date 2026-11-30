import type * as THREE from 'three'
import { box, cyl, group, mesh, rbox, tor, turn } from '../geometry'
import type { TownKit } from './town-kit'

export function buildInn(g: THREE.Group, kit: TownKit) {
  const { wall, roof, trim, deep, raised, lit, woodDark, stone } = kit.colors
  const { bake, win, door, awning, barrel, bench, gable } = kit
  const s = group(g)
  mesh(rbox(5.2, 0.16, 4, 0.3), stone, s, 0, 0, 0)
  mesh(rbox(4.5, 1.75, 3, 0.14), wall, s, 0, 0.14, -0.1)
  mesh(rbox(4.3, 1.1, 2.8, 0.12), raised, s, 0, 1.85, -0.1)
  for (const x of [-2.2, -0.75, 0.75, 2.2]) mesh(box(0.14, 1.75, 0.12), woodDark, s, x, 1, 1.42)
  for (const y of [0.2, 1.86, 2.9]) mesh(box(4.5, 0.13, 0.13), woodDark, s, 0, y, 1.42)
  for (const k of [-1, 1]) turn(mesh(box(0.1, 1.3, 0.08), woodDark, s, k * 1.48, 2.35, 1.34), 0, 0, k * 0.7)
  gable(s, 5, 3.9, 1.7, 2.92, roof)
  door(s, 0, 1.46, 0.74, 1.15, trim)
  for (const x of [-1.48, 1.48]) {
    win(s, x, 1.05, 1.42, 0.62, 0.7, { box: true, shut: roof })
    win(s, x * 0.4, 2.45, 1.32, 0.4, 0.5)
  }
  awning(s, 0, 1.66, 1.44, 1.3, 5)
  mesh(rbox(0.6, 1.9, 0.6, 0.06), stone, s, 1.5, 3.3, -0.6)
  mesh(rbox(0.76, 0.16, 0.76, 0.06), deep, s, 1.5, 5.15, -0.6)
  mesh(box(0.08, 0.08, 0.9), woodDark, s, 2.3, 2.1, 1.8)
  mesh(cyl(0.4, 0.4, 0.08, 22), trim, s, 2.3, 1.6, 2.05).rotation.z = Math.PI / 2
  const moon = mesh(tor(0.18, 0.06, 3.6), lit, s, 2.36, 1.6, 2.05, true)
  turn(moon, 0, Math.PI / 2, 0.6)
  barrel(s, -2.4, 1.7)
  barrel(s, -2.95, 1.4)
  bench(s, 1.5, 2.0, 0)
  bake(s)
}

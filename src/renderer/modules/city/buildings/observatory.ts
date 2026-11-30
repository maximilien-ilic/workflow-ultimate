import * as THREE from 'three'
import { ball, cyl, group, mesh, rbox, tor, turn } from '../geometry'
import type { TownKit } from './town-kit'

export function buildObservatory(g: THREE.Group, kit: TownKit) {
  const { wall, roof, trim, deep, raised, sky, woodDark, metal, stone, gold } = kit.colors
  const { bake, win, door, bush } = kit
  const s = group(g)
  mesh(cyl(2.5, 2.7, 0.2, 30), stone, s, 0, 0.1)
  mesh(cyl(2.0, 2.15, 2.1, 30), wall, s, 0, 1.2)
  for (let i = 0; i < 10; i++) {
    const t = (i / 10) * 6.283 + 0.31
    mesh(rbox(0.24, 2, 0.24, 0.06), raised, s, Math.sin(t) * 2.08, 0.18, Math.cos(t) * 2.08)
  }
  for (let i = 1; i < 10; i++) {
    const t = (i / 10) * 6.283
    win(s, Math.sin(t) * 2.07, 1.35, Math.cos(t) * 2.07, 0.34, 0.7, { ry: t })
  }
  door(s, 0, 2.05, 0.66, 1.05, roof)
  mesh(cyl(2.3, 2.2, 0.2, 30), trim, s, 0, 2.32)
  for (let i = 0; i < 24; i++) {
    const t = (i / 24) * 6.283
    mesh(cyl(0.025, 0.025, 0.34, 6), gold, s, Math.sin(t) * 2.18, 2.58, Math.cos(t) * 2.18, true)
  }
  turn(mesh(tor(2.18, 0.035), gold, s, 0, 2.76, 0), Math.PI / 2)
  bake(s)
  const d = group(g, 0, 2.4, 0)
  mesh(new THREE.SphereGeometry(1.95, 32, 14, 0, Math.PI * 2, 0, Math.PI / 2), trim, d)
  for (let i = 0; i < 8; i++)
    turn(mesh(tor(1.96, 0.035, Math.PI), raised, d, 0, 0, 0, true), 0, (i * Math.PI) / 8, 0)
  turn(
    mesh(new THREE.CylinderGeometry(2.0, 2.0, 0.62, 14, 1, false, -0.1, 1.35), deep, d, 0, 0, 0),
    0,
    0,
    Math.PI / 2,
  ).rotation.x = 0.15
  const tube = group(d, 0, 1.1, 0.75)
  tube.rotation.x = 0.85
  mesh(cyl(0.3, 0.34, 1.5), gold, tube, 0, 0.5, 0)
  mesh(cyl(0.38, 0.36, 0.9), metal, tube, 0, 1.6, 0)
  mesh(cyl(0.43, 0.43, 0.12), gold, tube, 0, 2.05, 0)
  const lens = sky.clone()
  mesh(cyl(0.34, 0.34, 0.05), lens, tube, 0, 2.1, 0, true)
  mesh(cyl(0.4, 0.4, 0.1), woodDark, tube, 0, 0.9, 0)
  mesh(ball(0.14), gold, d, 0, 2.05, 0)
  bake(d)
  bush(g, -2.4, 1.6, 1)
  bush(g, 2.4, 1.6, 1)
  return {
    pose(active: boolean, time: number) {
      d.rotation.y = active ? time * 0.55 : 0
      lens.color.copy(sky.color)
      lens.emissive.copy(sky.color)
      lens.emissiveIntensity = active ? 0.55 + 0.2 * Math.sin(time * 2) : 0
    },
    dispose: () => lens.dispose(),
  }
}

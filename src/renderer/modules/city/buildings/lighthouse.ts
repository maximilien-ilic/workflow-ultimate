import * as THREE from 'three'
import { ball, box, cyl, group, lathe, mesh, rbox, tor, turn } from '../geometry'
import type { TownKit } from './town-kit'
import { lacquerColor } from '../materials'

export function buildLighthouse(g: THREE.Group, kit: TownKit) {
  const { wall, roof, trim, deep, lit, woodDark, stone, gold } = kit.colors
  const { bake, win, door, gable } = kit
  const s = group(g)
  for (const [x, z, r] of [
    [0, 0, 1.9],
    [1.3, 0.9, 0.8],
    [-1.4, 0.7, 0.9],
    [0.8, -1.3, 1],
    [-0.9, -1.2, 1.1],
  ] as const) {
    const o = mesh(ball(r, 9), stone, s, x, 0, z)
    o.scale.y = 0.42
  }
  const R = (y: number) => 1.22 - y * 0.085
  for (let i = 0; i < 7; i++) mesh(cyl(R(i + 1), R(i), 0.82, 28), i % 2 ? roof : wall, s, 0, 0.9 + i * 0.8, 0)
  for (const [y, t] of [
    [2.2, 0],
    [4.2, 0.7],
    [4.2, -0.9],
  ] as const)
    win(s, Math.sin(t) * R(y - 0.6), y, Math.cos(t) * R(y - 0.6), 0.26, 0.42, { ry: t })
  door(s, 0, 1.2, 0.56, 1.35, trim)
  mesh(cyl(1.15, 0.8, 0.26, 28), stone, s, 0, 6.35)
  for (let i = 0; i < 16; i++) {
    const t = (i / 16) * 6.283
    mesh(cyl(0.025, 0.025, 0.42, 6), deep, s, Math.sin(t) * 1.06, 6.68, Math.cos(t) * 1.06, true)
  }
  turn(mesh(tor(1.06, 0.04), deep, s, 0, 6.9, 0), Math.PI / 2)
  for (let i = 0; i < 6; i++) {
    const t = (i / 6) * 6.283
    mesh(box(0.06, 1, 0.06), woodDark, s, Math.sin(t) * 0.6, 6.98, Math.cos(t) * 0.6, true)
  }
  mesh(
    lathe(
      [
        [0.95, 0],
        [0.8, 0.24],
        [0.4, 0.55],
        [0.1, 0.9],
        [0.001, 1],
      ],
      24,
    ),
    roof,
    s,
    0,
    7.48,
  )
  mesh(ball(0.14), gold, s, 0, 8.5, 0)
  const h = group(s, 1.9, 0.2, -0.5)
  mesh(rbox(1.5, 1.1, 1.6, 0.12), wall, h)
  gable(h, 1.8, 2, 0.75, 1.1, roof)
  win(h, 0, 0.65, 0.8, 0.4, 0.45, { shut: trim })
  bake(s)
  const lantern = mesh(cyl(0.6, 0.6, 1, 12), deep, g, 0, 6.98)
  const b = group(g, 0, 6.98, 0),
    bm = new THREE.MeshBasicMaterial({
      color: lacquerColor('#ffe9b0'),
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  for (const k of [-1, 1]) {
    const o = new THREE.Mesh(new THREE.ConeGeometry(1.5, 9, 20, 1, true), bm)
    o.rotation.z = (k * Math.PI) / 2
    o.position.x = k * 4.6
    b.add(o)
  }
  b.visible = false
  return {
    update(openPr: boolean, reviewing: boolean, time: number) {
      lantern.material = openPr || reviewing ? lit : deep
      b.visible = reviewing
      b.rotation.y = time * 0.5
    },
    dispose: () => bm.dispose(),
  }
}

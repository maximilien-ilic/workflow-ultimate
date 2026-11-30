import * as THREE from 'three'
import { ball, box, cone, cyl, group, mesh, rbox, tor, turn } from '../geometry'
import type { TownKit } from './town-kit'

export function buildConstruction(g: THREE.Group, kit: TownKit) {
  const { wall, roof, trim, deep, raised, green, path, sky, wood, woodDark, metal, stone, gold } = kit.colors
  const { bake, win, door, awning, crate, barrel, tiles } = kit
  const crane = group(g),
    floors: { floor: THREE.Group; scaffold: THREE.Group }[] = []
  const base = group(g)
  mesh(rbox(4.5, 0.16, 3.9, 0.3), stone, base, 0, 0, -0.1)
  mesh(rbox(0.9, 0.1, 1.6, 0.2), path, base, 0, 0.04, 2.2)
  const X = 2.35
  mesh(box(0.3, 8.2, 0.3), gold, crane, X, 4.1, -1.1)
  for (let y = 0.4; y < 8; y += 0.55)
    turn(mesh(box(0.36, 0.05, 0.36), woodDark, crane, X, y, -1.1, true), 0, 0.78)
  mesh(rbox(0.9, 0.3, 0.9, 0.1), stone, crane, X, 0.1, -1.1)
  mesh(rbox(0.62, 0.7, 0.62, 0.1), roof, crane, X, 7.5, -1.1)
  mesh(box(0.4, 0.32, 0.05), sky, crane, X, 7.95, -0.78, true)
  mesh(box(5, 0.2, 0.22), gold, crane, X - 1.5, 8.45, -1.1)
  mesh(rbox(0.6, 0.5, 0.5, 0.06), metal, crane, X + 1, 8.0, -1.1)
  mesh(cone(0.16, 0.8, 4), gold, crane, X, 8.9, -1.1)
  bake(crane)
  crate(base, -2.1, 0.1, 1.1, 0.6)
  crate(base, -2.15, 0.7, 1.1, 0.42, raised)
  barrel(base, 2.05, 1.2)
  bake(base)
  for (let k = 0; k < 4; k++) {
    const f = group(g),
      w = 3.3 - k * 0.22,
      d = 2.8 - k * 0.18,
      y = 0.14 + k * 1.28,
      fz = d / 2
    mesh(rbox(w, 1.22, d, 0.16), k % 2 ? raised : wall, f, 0, y, 0)
    mesh(rbox(w + 0.24, 0.14, d + 0.24, 0.18), k % 2 ? wall : trim, f, 0, y + 1.14, 0)
    for (const a of [-1, 1])
      for (const b of [-1, 1])
        mesh(rbox(0.2, 1.16, 0.2, 0.05), stone, f, a * (w / 2 - 0.04), y, b * (d / 2 - 0.04))
    if (!k) {
      door(f, 0, fz + 0.02, 0.62, 0.92)
      awning(f, 0, 1.28, fz, 1.5)
      win(f, -1.1, 0.84, fz, 0.42, 0.5, { box: true })
      win(f, 1.1, 0.84, fz, 0.42, 0.5, { box: true })
    } else {
      const s = [trim, roof, green][k - 1]
      for (const x of [-0.95, 0, 0.95])
        if (x || k !== 2)
          win(f, x * (1 - k * 0.05), y + 0.66, fz, 0.38, 0.56, {
            shut: x ? undefined : s,
            box: x !== 0 && k === 1,
          })
      if (k === 2) {
        win(f, 0, y + 0.62, fz, 0.5, 0.76)
        mesh(rbox(1.2, 0.1, 0.55, 0.06), stone, f, 0, y + 0.06, fz + 0.25)
        for (let j = -4; j <= 4; j++)
          mesh(cyl(0.02, 0.02, 0.36, 6), deep, f, j * 0.13, y + 0.32, fz + 0.48, true)
        mesh(box(1.16, 0.05, 0.05), deep, f, 0, y + 0.5, fz + 0.48)
      }
    }
    for (const s of [-1, 1])
      for (const z of [-0.6, 0.6])
        win(f, s * (w / 2), y + 0.66, z * (1 - k * 0.07), 0.36, 0.5, { ry: (s * Math.PI) / 2 })
    bake(f)
    const sc = group(g)
    for (const x of [-1, 1])
      for (const z of [-1, 1])
        mesh(cyl(0.045, 0.045, 1.5, 7), wood, sc, x * (w / 2 + 0.12), y + 2, z * (d / 2 + 0.12))
    for (const z of [-1, 1]) {
      mesh(box(w + 0.5, 0.06, 0.3), wood, sc, 0, y + 1.95, z * (d / 2 + 0.16))
      turn(mesh(cyl(0.03, 0.03, w * 0.9, 6), woodDark, sc, 0, y + 2.3, z * (d / 2 + 0.12), true), 0, 0, 1.1)
    }
    bake(sc)
    floors.push({ floor: f, scaffold: sc })
  }
  const top = group(g),
    y = 5.26
  tiles(top, 2.3, 1.7, y, 4, roof)
  top.children.forEach((o) => {
    if (!(o instanceof THREE.Mesh)) return
    o.rotation.z = o.geometry.type === 'TorusGeometry' ? Math.PI / 4 : 0
    if (o.geometry.type !== 'TorusGeometry') o.rotation.y = Math.PI / 4
  })
  mesh(rbox(0.4, 1, 0.4, 0.05), stone, top, 0.85, y + 0.2, -0.5)
  mesh(rbox(0.52, 0.14, 0.52, 0.06), deep, top, 0.85, y + 1.15, -0.5)
  mesh(cyl(0.04, 0.04, 1.5, 8), woodDark, top, 0, y + 2.3, 0)
  mesh(ball(0.09, 10), gold, top, 0, y + 3.08, 0)
  bake(top)
  const flag = group(g, 0.04, y + 2.8, 0)
  for (let j = 0; j < 4; j++) mesh(box(0.24, 0.46, 0.04), j % 2 ? wall : green, flag, 0.12 + j * 0.22, 0, 0)
  top.add(flag)
  flag.position.set(0.04, y + 2.8, 0)
  const hook = group(g, -0.4, 8.4, -1.1)
  mesh(cyl(0.02, 0.02, 1.5, 6), woodDark, hook, 0, -0.8, 0)
  turn(mesh(tor(0.1, 0.03, 4.4), metal, hook, 0, -1.62, 0), 0, 0, 2)
  crate(hook, 0, -2.3, 0, 0.55, raised)
  bake(hook)

  return {
    update(working: boolean, merged: boolean) {
      const levels = merged ? floors.length : 2
      floors.forEach(({ floor, scaffold }, index) => {
        floor.visible = index < levels
        scaffold.visible = !merged && index === levels - 1
      })
      top.visible = merged
      crane.visible = working || !merged
      hook.visible = crane.visible
      if (!working) swingCrane(0)
    },
    swingCrane,
  }

  function swingCrane(time: number) {
    hook.position.x = -0.5 + Math.sin(time * 0.7) * 1.1
    hook.rotation.z = Math.sin(time * 1.4) * 0.05
  }
}

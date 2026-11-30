import * as THREE from 'three'
import { ball, box, cone, cyl, extrude, group, lathe, mesh, randomFrom, rbox, turn } from './geometry'
import type { TownKit } from './buildings/town-kit'

export function buildTerrain(parent: THREE.Group, radius: number, kit: TownKit) {
  const { salt, lake, tree, deep, raised, ridge, path, stone } = kit.colors
  const { bake, lamp, bush } = kit
  function blob(radius: number, rough: number, seed: number, h: number, bevel: number) {
    const r = randomFrom(seed),
      s = new THREE.Shape(),
      pts = []
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2
      pts.push(
        new THREE.Vector2(
          Math.cos(a) * radius * (1 + (r() - 0.5) * rough),
          Math.sin(a) * radius * (1 + (r() - 0.5) * rough),
        ),
      )
    }
    pts.push(pts[0]!.clone())
    s.setFromPoints(new THREE.SplineCurve(pts).getPoints(120))
    return extrude(s, h, bevel)
  }
  const ground = group(parent)
  mesh(cyl(radius + 58, radius + 58, 0.4, 60), lake, parent, 0, -0.95).receiveShadow = true
  mesh(blob(radius + 7, 0.05, 41, 1.0, 0.28), stone, ground, 0, -1.08)
  mesh(blob(radius + 6.6, 0.045, 41, 0.5, 0.16), salt, ground, 0, -0.5)
  mesh(blob(6.5, 0.07, 23, 0.1, 0.03), deep, ground, 0, -0.035, 0, true)
  mesh(blob(6.15, 0.07, 23, 0.1, 0.03), lake, ground, 0, -0.015, 0, true)
  const pave = randomFrom(5)
  for (let k = 0; k < 2; k++)
    for (let i = 0; i < 46; i++) {
      const a = ((i + k * 0.5) / 46) * Math.PI * 2 + (pave() - 0.5) * 0.03,
        d = 7.65 + k * 0.72 + (pave() - 0.5) * 0.12
      mesh(
        rbox(0.62 + pave() * 0.18, 0.09, 0.5 + pave() * 0.14, 0.14),
        i % 5 ? path : raised,
        ground,
        Math.cos(a) * d,
        -0.015,
        Math.sin(a) * d,
        true,
      ).rotation.y = -a + Math.PI / 2
    }
  for (let i = 0; i < 44; i++) {
    const a = pave() * 6.28,
      d = 9.4 + pave() * (radius - 4.6),
      w = 0.4 + pave() * 1.1
    turn(
      mesh(box(w, 0.012, 0.035), path, ground, Math.cos(a) * d, 0.008, Math.sin(a) * d, true),
      0,
      pave() * 3,
    )
  }
  for (let i = 0; i < 26; i++) {
    const a = pave() * 6.28,
      d = radius + 4.6 + pave() * 1.6,
      s = 0.16 + pave() * 0.34
    const o = mesh(ball(s, 7), stone, ground, Math.cos(a) * d, 0.05, Math.sin(a) * d)
    o.scale.y = 0.65
  }
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2
    lamp(ground, Math.cos(a) * 9.35, Math.sin(a) * 9.35)
    bush(ground, Math.cos(a) * 12.2, Math.sin(a) * 12.2, 0.85 + pave() * 0.4)
    bush(ground, Math.cos(a + 0.06) * 16.3, Math.sin(a + 0.06) * 16.3, 1.1)
  }
  const hills = randomFrom(91)
  for (let i = 0; i < 24; i++) {
    const t = (i / 24) * Math.PI * 2,
      d = radius + 32.4 + hills() * 10,
      h = 3 + hills() * 5
    const o = mesh(
      lathe(
        [
          [7 + hills() * 4, -1],
          [5, h * 0.4],
          [2.2, h * 0.8],
          [0.001, h],
        ],
        9,
      ),
      ridge,
      ground,
      Math.cos(t) * d,
      -0.6,
      Math.sin(t) * d,
      true,
    )
    o.rotation.y = hills() * 6
  }
  function growTree(x: number, z: number, s: number, seed: number) {
    const r = randomFrom(seed),
      g = group(ground, x, 0, z)
    ;(function limb(p: THREE.Vector3, dir: THREE.Vector3, len: number, w: number, depth: number) {
      if (depth > 4) return
      const bend = p
          .clone()
          .addScaledVector(dir, len * 0.5)
          .add(new THREE.Vector3((r() - 0.5) * len * 0.25, 0, (r() - 0.5) * len * 0.25)),
        e = p.clone().addScaledVector(dir, len)
      mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([p, bend, e]), 4, w * 0.82, 7), tree, g)
      mesh(ball(w * 0.84, 7), tree, g, e.x, e.y, e.z)
      for (let i = 0; i < 2; i++)
        limb(
          e,
          dir
            .clone()
            .add(new THREE.Vector3((r() - 0.5) * 1.3, 0.25, (r() - 0.5) * 1.3))
            .normalize(),
          len * 0.7,
          w * 0.62,
          depth + 1,
        )
    })(new THREE.Vector3(), new THREE.Vector3(0, 1, 0), s, s * 0.13, 0)
    for (let i = 0; i < 5; i++)
      turn(
        mesh(
          cone(s * 0.07, s * 0.5, 7),
          tree,
          g,
          Math.cos(i * 1.26) * s * 0.16,
          0.06,
          Math.sin(i * 1.26) * s * 0.16,
        ),
        Math.sin(i * 1.26) * 1.2,
        0,
        -Math.cos(i * 1.26) * 1.2,
      )
  }
  ;(
    [
      [1.2, 0.4, 1.5, 3],
      [-2, 1.6, 1.1, 8],
      [16.6, 6.8, 1.2, 12],
      [-16.6, 6.9, 1.4, 17],
      [6.8, -16.6, 1.1, 21],
      [-6.9, -16.7, 1.3, 29],
      [-6.8, 16.6, 1, 33],
      [6.9, 16.5, 1.2, 39],
    ] as const
  ).forEach(([x, z, size, seed]) => growTree(x, z, size, seed))
  bake(ground)
}

import * as THREE from 'three'
import {
  ball,
  box,
  cone,
  cyl,
  group,
  lathe,
  merge,
  mesh,
  rbox,
  tor,
  transformedGeometry,
  turn,
} from '../geometry'
import type { Materials } from '../materials'

type WindowDetails = { ry?: number; frame?: THREE.Material; shut?: THREE.Material; box?: boolean }

export function createTownKit(materials: Materials) {
  const { town: colors, outline } = materials
  const { wall, roof, trim, deep, raised, lit, green, wood, woodDark, metal, stone, gold, blush } = colors
  function win(
    p: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    w = 0.42,
    h = 0.56,
    opt: WindowDetails = {},
  ) {
    const g = group(p, x, y, z)
    g.rotation.y = opt.ry || 0
    mesh(rbox(w + 0.14, h + 0.14, 0.1, 0.05), opt.frame || woodDark, g, 0, -h / 2 - 0.07, 0)
    mesh(box(w, h, 0.05), lit, g, 0, 0, 0.05, true)
    mesh(box(0.04, h, 0.04), woodDark, g, 0, 0, 0.08, true)
    mesh(box(w, 0.04, 0.04), woodDark, g, 0, 0.03, 0.08, true)
    if (opt.shut)
      for (const k of [-1, 1]) {
        mesh(box(0.17, h + 0.06, 0.06), opt.shut, g, k * (w / 2 + 0.17), 0, 0.04)
        for (const j of [-0.14, 0, 0.14])
          mesh(box(0.12, 0.025, 0.03), woodDark, g, k * (w / 2 + 0.17), j, 0.08, true)
      }
    if (opt.box) {
      mesh(box(w + 0.16, 0.12, 0.18), wood, g, 0, -h / 2 - 0.08, 0.12)
      for (const k of [-0.18, 0, 0.18]) {
        mesh(ball(0.085, 10), blush, g, k, -h / 2 + 0.03, 0.13)
        mesh(ball(0.06, 8), green, g, k + 0.08, -h / 2 - 0.01, 0.18, true)
      }
    }
  }
  function door(p: THREE.Object3D, x: number, z: number, w = 0.6, h = 1, m = trim) {
    const g = group(p, x, 0, z)
    mesh(rbox(w + 0.2, h + 0.16, 0.12, 0.06), woodDark, g)
    mesh(box(w, h, 0.08), m, g, 0, h / 2, 0.08)
    mesh(box(w * 0.3, h * 0.34, 0.04), raised, g, 0, h * 0.68, 0.12, true)
    mesh(ball(0.045, 8), gold, g, w * 0.32, h * 0.45, 0.15, true)
    mesh(rbox(w + 0.6, 0.12, 0.5, 0.08), stone, g, 0, 0, 0.28)
  }
  function awning(p: THREE.Object3D, x: number, y: number, z: number, w: number, n = 6) {
    for (let i = 0; i < n; i++) {
      const o = mesh(
        box(w / n, 0.05, 0.62),
        i % 2 ? wall : roof,
        p,
        x - w / 2 + (w / n) * (i + 0.5),
        y,
        z + 0.26,
      )
      o.rotation.x = 0.42
      mesh(
        cyl(w / n / 2, w / n / 2, 0.05, 14),
        i % 2 ? wall : roof,
        p,
        x - w / 2 + (w / n) * (i + 0.5),
        y - 0.14,
        z + 0.53,
      ).rotation.x = Math.PI / 2
    }
  }
  function lamp(p: THREE.Object3D, x: number, z: number) {
    const g = group(p, x, 0, z)
    mesh(cyl(0.13, 0.18, 0.16), stone, g, 0, 0.08, 0)
    mesh(cyl(0.045, 0.06, 1.7, 10), woodDark, g, 0, 0.95, 0)
    mesh(cyl(0.15, 0.1, 0.28, 8), lit, g, 0, 1.92, 0)
    mesh(cone(0.22, 0.18, 8), deep, g, 0, 2.14, 0)
    mesh(ball(0.04, 8), gold, g, 0, 2.26, 0)
  }
  function bush(p: THREE.Object3D, x: number, z: number, s = 1) {
    const g = group(p, x, 0, z)
    g.scale.setScalar(s)
    for (const [a, b, c, d] of [
      [0, 0.22, 0, 0.34],
      [0.28, 0.16, 0.1, 0.25],
      [-0.27, 0.15, 0.06, 0.24],
      [0.02, 0.18, 0.26, 0.24],
    ] as const)
      mesh(ball(d), blush, g, a, b, c)
    for (const [a, b, c] of [
      [0.1, 0.5, 0.16],
      [-0.2, 0.34, 0.22],
      [0.32, 0.34, 0.22],
    ])
      mesh(ball(0.05, 8), wall, g, a, b, c, true)
  }
  function crate(p: THREE.Object3D, x: number, y: number, z: number, s = 0.7, m = wood) {
    const g = group(p, x, y, z)
    mesh(rbox(s, s, s, 0.04), m, g)
    for (const k of [-1, 1]) {
      mesh(box(s + 0.04, 0.08, s + 0.04), woodDark, g, 0, k < 0 ? 0.07 : s - 0.07, 0, true)
      mesh(box(0.08, s, 0.04), woodDark, g, k * s * 0.4, s / 2, s / 2 + 0.01, true)
    }
  }
  function barrel(p: THREE.Object3D, x: number, z: number) {
    const g = group(p, x, 0, z)
    mesh(
      lathe(
        [
          [0.001, 0],
          [0.22, 0.01],
          [0.29, 0.33],
          [0.22, 0.66],
          [0.001, 0.67],
        ],
        16,
      ),
      wood,
      g,
    )
    for (const y of [0.13, 0.33, 0.53])
      mesh(tor(0.265 + (y === 0.33 ? 0.03 : -0.01), 0.022), metal, g, 0, y, 0, true).rotation.x = Math.PI / 2
  }
  function bench(p: THREE.Object3D, x: number, z: number, ry: number) {
    const g = group(p, x, 0, z)
    g.rotation.y = ry
    mesh(box(1.1, 0.08, 0.36), wood, g, 0, 0.36, 0)
    turn(mesh(box(1.1, 0.34, 0.06), wood, g, 0, 0.62, -0.18), -0.2)
    for (const k of [-0.42, 0.42]) mesh(box(0.08, 0.36, 0.32), metal, g, k, 0.18, 0)
  }
  function gable(p: THREE.Object3D, w: number, d: number, h: number, y: number, m: THREE.MeshToonMaterial) {
    const s = new THREE.Shape()
    s.moveTo(-d / 2, 0)
    s.lineTo(0, h)
    s.lineTo(d / 2, 0)
    s.lineTo(-d / 2, 0)
    const g = new THREE.ExtrudeGeometry(s, {
      depth: w,
      bevelEnabled: true,
      bevelSize: 0.06,
      bevelThickness: 0.06,
      bevelSegments: 2,
    })
    g.translate(0, 0, -w / 2)
    g.rotateY(Math.PI / 2)
    mesh(g, m, p, 0, y, 0)
    const len = Math.hypot(d / 2, h),
      a = Math.atan2(h, d / 2)
    for (const k of [-1, 1])
      for (let i = 0; i < 5; i++) {
        const t = (i + 0.5) / 5
        for (let j = 0; j < 9; j++)
          turn(
            mesh(
              rbox(w / 9 - 0.02, 0.05, len / 5 + 0.05, 0.06),
              (i + j) % 4 ? m : deep,
              p,
              -w / 2 + (w / 9) * (j + 0.5),
              y + h * t + 0.02,
              ((k * d) / 2) * (1 - t),
              true,
            ),
            k * a,
          )
      }
    mesh(box(w + 0.14, 0.14, 0.16), deep, p, 0, y + h + 0.06, 0)
  }
  function tiles(p: THREE.Object3D, r: number, h: number, y: number, n: number, m: THREE.MeshToonMaterial) {
    mesh(cone(r, h, n), m, p, 0, y + h / 2, 0)
    for (let i = 0; i < 4; i++) {
      const t = i / 4.4,
        rr = r * (1 - t) + 0.02
      turn(
        mesh(new THREE.TorusGeometry(rr, 0.05, 6, n * 2), i % 2 ? m : deep, p, 0, y + h * t + 0.02, 0, true),
        Math.PI / 2,
      )
    }
  }

  function bake(root: THREE.Group) {
    const parts = new Map<THREE.Material, THREE.BufferGeometry[]>()
    const original = new Set<THREE.BufferGeometry>()
    const edges: THREE.BufferGeometry[] = []
    root.updateWorldMatrix(true, true)
    const inverse = root.matrixWorld.clone().invert()
    root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return
      const material = object.material as THREE.Material
      const relative = new THREE.Matrix4().multiplyMatrices(inverse, object.matrixWorld)
      const transformed = transformedGeometry(object.geometry, relative)
      if (!parts.has(material)) parts.set(material, [])
      parts.get(material)!.push(transformed)
      if (!object.userData.flat) edges.push(transformed.clone())
      original.add(object.geometry)
    })
    root.clear()
    for (const geometry of original) geometry.dispose()
    for (const [material, batch] of parts) {
      const part = mesh(merge(batch), material, root)
      part.castShadow = part.receiveShadow = true
    }
    if (edges.length) mesh(merge(edges), outline, root)
  }

  return { colors, bake, win, door, awning, lamp, bush, crate, barrel, bench, gable, tiles }
}

export type TownKit = ReturnType<typeof createTownKit>

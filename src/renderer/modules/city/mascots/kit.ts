import * as THREE from 'three'
import { cyl, group, lathe, mesh, tor, turn } from '../geometry'
import type { Materials } from '../materials'

export function createMascotKit(materials: Materials) {
  const { toon, outline, sphereOutline } = materials
  const C = {
    ink: toon('#2a1a22'),
    white: toon('#fff8f3'),
    cream: toon('#fbe3cc'),
    blush: toon('#f39aa5'),
    fox: toon('#e2703a'),
    foxDark: toon('#5b2c25'),
    otter: toon('#8c5a3f'),
    otterDark: toon('#6b4230'),
    bear: toon('#6f4a3a'),
    bearDark: toon('#553629'),
    owl: toon('#b98d68'),
    owlDark: toon('#8d6548'),
    heron: toon('#dfe9f0'),
    heronDark: toon('#5f87a3'),
    beak: toon('#f2a33c'),
    yellow: toon('#f7c64a'),
    leather: toon('#a9683d'),
    metal: toon('#b9c6cf'),
    navy: toon('#26364f'),
    gold: toon('#e8b84a'),
    paper: toon('#f6ead2'),
    glass: toon('#aee3f2'),
  }
  const uniforms = { 'claude-code': toon('#d92a4d'), codex: toon('#2b7fb0') }
  const sphere = new THREE.SphereGeometry(1, 16, 12)

  function put(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    parent: THREE.Object3D,
    x = 0,
    y = 0,
    z = 0,
    edged = true,
  ) {
    const object = mesh(geometry, material, parent, x, y, z)
    object.castShadow = edged
    if (edged) object.add(new THREE.Mesh(geometry, outline))
    return object
  }

  function orb(
    material: THREE.Material,
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy = sx,
    sz = sx,
    edged = true,
  ) {
    const object = put(sphere, material, parent, x, y, z, false)
    object.scale.set(sx, sy, sz)
    object.castShadow = edged
    if (edged) {
      const rim = new THREE.Mesh(sphere, sphereOutline)
      rim.scale.set(1 + 0.02 / sx, 1 + 0.02 / sy, 1 + 0.02 / sz)
      object.add(rim)
    }
    return object
  }

  function rig(team: keyof typeof uniforms) {
    const root = new THREE.Group()
    const body = group(root)
    const head = group(body, 0, 1.28, 0)
    const blink: THREE.Group[] = []
    const legs: THREE.Group[] = []
    const arms: THREE.Group[] = []
    const T = uniforms[team]

    function eyes(parent: THREE.Group, x: number, y: number, z: number, s: number, iris?: THREE.Material) {
      for (const k of [-1, 1]) {
        const eye = group(parent, k * x, y, z)
        if (iris) {
          orb(C.white, eye, 0, 0, 0, s * 1.75, s * 1.75, s * 0.7)
          orb(iris, eye, 0, 0, s * 0.5, s * 1.25, s * 1.25, s * 0.5, false)
        }
        orb(C.ink, eye, 0, 0, iris ? s * 0.85 : 0, s * 0.85, s * 1.1, s * 0.5, false)
        orb(C.white, eye, s * 0.28, s * 0.4, iris ? s * 1.3 : s * 0.42, s * 0.3, s * 0.3, s * 0.2, false)
        blink.push(eye)
      }
    }

    function blush(parent: THREE.Group, x: number, y: number, z: number) {
      for (const k of [-1, 1]) turn(orb(C.blush, parent, k * x, y, z, 0.09, 0.055, 0.03, false), 0, k * 0.55)
    }

    function smile(parent: THREE.Group, y: number, z: number, w = 0.07) {
      for (const k of [-1, 1])
        turn(put(tor(w, 0.014, Math.PI), C.ink, parent, k * w, y, z, false), 0, 0, Math.PI)
    }

    function hammer(parent: THREE.Group) {
      const handle = group(parent, 0, -0.34, 0.1)
      put(cyl(0.035, 0.04, 0.6), C.leather, handle, 0, 0.18, 0)
      turn(put(cyl(0.1, 0.1, 0.34), C.metal, handle, 0, 0.48, 0), Math.PI / 2)
      return turn(handle, 0.5)
    }

    function leg(material: THREE.Material, foot: THREE.Material, w = 0.13, x = 0.19, h = 0.36) {
      for (const k of [-1, 1]) {
        const joint = group(root, k * x, h)
        put(cyl(w * 0.85, w, h), material, joint, 0, -h / 2)
        orb(foot, joint, 0, -h + 0.07, 0.07, w * 1.25, 0.09, w * 1.7)
        legs.push(joint)
      }
    }

    function arm(sleeve: THREE.Material, hand: THREE.Material, x = 0.4, y = 1.02, w = 0.1) {
      for (const k of [-1, 1]) {
        const joint = group(body, k * x, y)
        joint.rotation.z = k * 0.32
        put(
          lathe([
            [0.001, 0.05],
            [w, 0],
            [w * 1.05, -0.2],
            [w * 0.95, -0.32],
            [0.001, -0.38],
          ]),
          sleeve,
          joint,
        )
        orb(hand, joint, 0, -0.4, 0.02, w * 1.15)
        arms.push(joint)
      }
    }

    function torso(material: THREE.Material, w = 0.42) {
      return put(
        lathe([
          [0.001, 0.26],
          [w * 0.8, 0.3],
          [w * 1.02, 0.52],
          [w * 0.92, 0.8],
          [w * 0.55, 1.08],
          [0.001, 1.14],
        ]),
        material,
        body,
      )
    }

    return {
      C,
      T,
      root,
      body,
      head,
      blink,
      legs,
      arms,
      put,
      orb,
      leg,
      arm,
      torso,
      eyes,
      blush,
      smile,
      hammer,
    }
  }

  return { rig, dispose: () => sphere.dispose() }
}

export type MascotKit = ReturnType<ReturnType<typeof createMascotKit>['rig']>

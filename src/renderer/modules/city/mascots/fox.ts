import * as THREE from 'three'
import { box, cyl, cone, lathe, tor, tube, turn, group } from '../geometry'
import type { MascotKit } from './kit'

export function fox({
  C,
  T,
  body,
  head,
  put,
  orb,
  leg,
  arm,
  arms,
  torso,
  eyes,
  blush,
  smile,
  hammer,
}: MascotKit) {
  leg(C.foxDark, C.leather)
  torso(C.fox)
  orb(C.cream, body, 0, 0.86, 0.2, 0.24, 0.26, 0.16, false)
  put(
    lathe([
      [0.001, 0.25],
      [0.36, 0.29],
      [0.445, 0.5],
      [0.43, 0.68],
      [0.4, 0.7],
    ]),
    T,
    body,
  )
  put(cyl(0.2, 0.22, 0.26, 18), T, body, 0, 0.82, 0.27).scale.z = 0.3
  for (const k of [-1, 1]) {
    put(
      tube(
        [
          [k * 0.16, 0.92, 0.34],
          [k * 0.24, 1.08, 0.16],
          [k * 0.22, 1.0, -0.2],
          [k * 0.12, 0.7, -0.4],
        ],
        0.035,
      ),
      T,
      body,
    )
    orb(C.gold, body, k * 0.15, 0.9, 0.36, 0.04)
  }
  turn(put(tor(0.43, 0.045), C.leather, body, 0, 0.5, 0), Math.PI / 2)
  put(box(0.14, 0.12, 0.06), C.gold, body, 0, 0.5, 0.45)
  put(box(0.14, 0.18, 0.14), C.leather, body, -0.42, 0.42, 0.12)
  arm(C.fox, C.foxDark)
  const tool = hammer(arms[1]!)
  orb(C.fox, head, 0, 0.12, 0, 0.52, 0.46, 0.48)
  for (const k of [-1, 1]) {
    orb(C.white, head, k * 0.23, -0.02, 0.23, 0.27, 0.22, 0.24, false)
    const e = group(head, k * 0.33, 0.5, -0.02)
    turn(e, 0, 0, -k * 0.32)
    put(cone(0.2, 0.48), C.fox, e).scale.z = 0.55
    const i = put(cone(0.12, 0.3), C.cream, e, 0, -0.04, 0.075, false)
    i.scale.z = 0.35
    put(cone(0.085, 0.17), C.foxDark, e, 0, 0.17, 0).scale.z = 0.6
  }
  orb(C.white, head, 0, -0.04, 0.44, 0.18, 0.13, 0.22)
  orb(C.ink, head, 0, 0.03, 0.64, 0.07, 0.055, 0.06)
  smile(head, -0.09, 0.6, 0.055)
  eyes(head, 0.2, 0.17, 0.43, 0.075)
  blush(head, 0.34, 0.0, 0.4)
  put(new THREE.SphereGeometry(0.33, 24, 12, 0, 7, 0, Math.PI / 2), C.yellow, head, 0, 0.48, 0.02)
  put(cyl(0.42, 0.42, 0.04, 28), C.yellow, head, 0, 0.48, 0.07)
  turn(put(tor(0.33, 0.035, Math.PI), C.yellow, head, 0, 0.48, 0.02), 0, Math.PI / 2)
  const tail = group(body, 0, 0.45, -0.38)
  turn(
    put(
      lathe([
        [0.001, 0],
        [0.1, 0.08],
        [0.26, 0.42],
        [0.24, 0.7],
        [0.1, 0.92],
        [0.001, 0.98],
      ]),
      C.fox,
      tail,
    ),
    -0.95,
  )
  const tip = put(
    lathe([
      [0.2, 0.72],
      [0.2, 0.78],
      [0.11, 0.93],
      [0.001, 1.0],
    ]),
    C.white,
    tail,
  )
  tip.rotation.x = -0.95
  tip.scale.set(1.14, 1.02, 1.14)

  return { tool, tail }
}

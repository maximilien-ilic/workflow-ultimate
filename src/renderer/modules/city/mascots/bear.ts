import * as THREE from 'three'
import { box, cyl, tor, turn, group } from '../geometry'
import type { MascotKit } from './kit'

export function bear({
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
  leg(C.bear, C.bearDark, 0.17, 0.23, 0.34)
  torso(C.bear, 0.52)
  put(new THREE.CylinderGeometry(0.44, 0.56, 0.62, 24, 1, true, -0.85, 1.7), C.leather, body, 0, 0.62, 0.02)
  put(box(0.3, 0.16, 0.05), C.bearDark, body, 0, 0.5, 0.54)
  turn(put(tor(0.3, 0.04), T, body, 0, 1.1, 0), Math.PI / 2)
  orb(T, body, 0, 1.0, 0.33, 0.1, 0.12, 0.06)
  arm(C.bear, C.leather, 0.48, 1.04, 0.14)
  const tool = hammer(arms[1]!)
  tool.scale.setScalar(1.35)
  orb(C.bear, head, 0, 0.16, 0, 0.56, 0.5, 0.5)
  for (const k of [-1, 1]) {
    orb(C.bear, head, k * 0.42, 0.56, -0.02, 0.18, 0.18, 0.11)
    orb(C.blush, head, k * 0.42, 0.56, 0.07, 0.1, 0.1, 0.05, false)
    put(cyl(0.13, 0.13, 0.1), C.metal, head, k * 0.16, 0.5, 0.4).rotation.x = 1.15
    turn(orb(C.glass, head, k * 0.16, 0.515, 0.45, 0.105, 0.105, 0.03, false), -0.4)
  }
  turn(put(tor(0.47, 0.045), C.leather, head, 0, 0.46, 0.0), 1.35)
  orb(C.cream, head, 0, 0.02, 0.4, 0.24, 0.18, 0.19)
  orb(C.ink, head, 0, 0.1, 0.56, 0.09, 0.065, 0.06)
  smile(head, -0.02, 0.57, 0.06)
  eyes(head, 0.22, 0.2, 0.46, 0.07)
  blush(head, 0.38, 0.03, 0.38)
  const tail = group(body, 0, 0.45, -0.48)
  orb(C.bear, tail, 0, 0, 0, 0.14)

  return { tool, tail }
}

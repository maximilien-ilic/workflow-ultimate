import * as THREE from 'three'
import { cyl, cone, lathe, tor, turn, group } from '../geometry'
import type { MascotKit } from './kit'

export function owl({ C, T, body, head, put, orb, leg, arm, arms, eyes, blush }: MascotKit) {
  leg(C.beak, C.beak, 0.07, 0.17, 0.2)
  put(
    lathe([
      [0.001, 0.14],
      [0.36, 0.2],
      [0.52, 0.5],
      [0.5, 0.82],
      [0.4, 1.1],
      [0.001, 1.2],
    ]),
    C.owl,
    body,
  )
  orb(C.cream, body, 0, 0.6, 0.26, 0.34, 0.4, 0.27, false)
  for (const [x, y] of [
    [-0.13, 0.78],
    [0.13, 0.78],
    [0, 0.68],
    [-0.2, 0.62],
    [0.2, 0.62],
    [-0.1, 0.54],
    [0.1, 0.54],
  ] as const)
    turn(orb(C.owlDark, body, x, y, 0.535 - Math.abs(x) * 0.3, 0.05, 0.035, 0.015, false), 0, x * 1.2)
  for (const k of [-1, 1]) {
    put(
      new THREE.CylinderGeometry(0.45, 0.57, 0.8, 18, 1, true, k > 0 ? 0.5 : Math.PI + 0.1, 2.55),
      C.white,
      body,
      0,
      0.6,
      0,
    )
    const lap = put(cone(0.13, 0.36, 3), C.paper, body, k * 0.24, 0.9, 0.4)
    turn(lap, 0.15, k * 0.3, Math.PI + k * 0.25).scale.z = 0.25
  }
  turn(put(tor(0.36, 0.05), T, body, 0, 1.06, 0), Math.PI / 2)
  const bow = group(body, 0, 1.0, 0.38)
  for (const k of [-1, 1]) turn(put(cone(0.1, 0.18), T, bow, k * 0.1), 0, 0, k * 1.57)
  orb(T, bow, 0, 0, 0, 0.06)
  arm(C.white, C.owlDark, 0.5, 1.0, 0.12)
  const tool = group(arms[1]!, 0, -0.46, 0.16)
  turn(tool, 1.1)
  put(cyl(0.07, 0.09, 0.3), C.gold, tool)
  put(cyl(0.1, 0.1, 0.2), C.navy, tool, 0, 0.22, 0)
  put(cyl(0.115, 0.115, 0.05), C.gold, tool, 0, 0.33, 0)
  orb(C.glass, tool, 0, 0.35, 0, 0.09, 0.03, 0.09, false)
  orb(C.owl, head, 0, 0.16, 0, 0.55, 0.46, 0.48)
  for (const k of [-1, 1]) {
    turn(orb(C.cream, head, k * 0.23, 0.17, 0.3, 0.27, 0.27, 0.19), 0, k * 0.25)
    const t = group(head, k * 0.36, 0.54, 0)
    turn(t, 0, 0, -k * 0.5)
    put(cone(0.13, 0.42), C.owlDark, t).scale.z = 0.6
  }
  eyes(head, 0.22, 0.18, 0.5, 0.115, C.yellow)
  turn(put(cone(0.085, 0.22), C.beak, head, 0, 0.04, 0.56), 2.5)
  for (const k of [-1, 1])
    turn(orb(C.owlDark, head, k * 0.24, 0.46, 0.42, 0.2, 0.05, 0.05), 0, k * 0.3, k * 0.3)
  blush(head, 0.42, 0, 0.36)
  const tail = group(body, 0, 0.28, -0.42)
  for (const k of [-1, 0, 1]) turn(orb(C.owlDark, tail, k * 0.12, 0, 0, 0.1, 0.22, 0.05), 0.7, 0, k * 0.3)

  return { tool, tail }
}

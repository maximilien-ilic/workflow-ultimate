import { box, cyl, cone, tor, tube, turn, group } from '../geometry'
import type { MascotKit } from './kit'

export function heron({ C, T, body, head, put, orb, leg, arms, eyes, blush }: MascotKit) {
  leg(C.beak, C.beak, 0.05, 0.14, 0.56)
  const b = group(body, 0, 0.12, 0)
  orb(C.heron, b, 0, 0.72, -0.04, 0.4, 0.4, 0.48)
  orb(C.white, b, 0, 0.68, 0.18, 0.3, 0.32, 0.28, false)
  for (const k of [-1, 0, 1]) turn(orb(C.heronDark, b, k * 0.12, 0.7, -0.46, 0.1, 0.07, 0.32), 0.35, k * 0.25)
  put(
    tube(
      [
        [0, 0.95, 0.2],
        [0, 1.18, 0.3],
        [0, 1.36, 0.14],
        [0, 1.6, 0.06],
      ],
      0.13,
    ),
    C.heron,
    b,
  )
  turn(put(tor(0.21, 0.085), T, b, 0, 1.08, 0.25), 1.2)
  turn(put(box(0.16, 0.42, 0.06), T, b, 0.16, 0.82, 0.45), -0.2, 0, 0.12)
  turn(put(box(0.16, 0.06, 0.065), C.white, b, 0.18, 0.68, 0.48, false), -0.2, 0, 0.12)
  for (const k of [-1, 1]) {
    const a = group(b, k * 0.37, 0.9, 0)
    a.rotation.z = k * 0.2
    orb(C.heronDark, a, 0, -0.2, -0.02, 0.09, 0.32, 0.22)
    orb(C.heron, a, k * 0.03, -0.12, 0.02, 0.08, 0.2, 0.17)
    orb(C.navy, a, 0, -0.42, -0.06, 0.06, 0.16, 0.1)
    arms.push(a)
  }
  const tool = group(arms[1]!, 0, -0.3, 0.3)
  turn(tool, -0.5)
  for (const k of [-1, 1]) {
    turn(put(box(0.24, 0.32, 0.035), T, tool, k * 0.115), 0, -k * 0.35)
    turn(put(box(0.21, 0.28, 0.04), C.paper, tool, k * 0.112, 0, 0.025, false), 0, -k * 0.35)
  }
  head.position.set(0, 1.84, 0.08)
  orb(C.white, head, 0, 0, 0, 0.33, 0.31, 0.33)
  orb(C.heronDark, head, 0, 0.13, -0.06, 0.3, 0.22, 0.29)
  for (const [k, l] of [
    [-1, 0.42],
    [0, 0.56],
    [1, 0.42],
  ] as const)
    turn(put(cone(0.05, l), C.navy, head, k * 0.08, 0.2, -0.36), -1.95, 0, k * 0.25)
  turn(put(cone(0.1, 0.7), C.beak, head, 0, -0.05, 0.6), Math.PI / 2)
  eyes(head, 0.16, 0.04, 0.27, 0.06)
  for (const k of [-1, 1]) {
    put(tor(0.12, 0.018), C.ink, head, k * 0.16, 0.04, 0.315, false)
    turn(put(cyl(0.012, 0.012, 0.3, 6), C.ink, head, k * 0.29, 0.05, 0.16, false), Math.PI / 2, 0, 0)
  }
  put(cyl(0.012, 0.012, 0.09, 6), C.ink, head, 0, 0.06, 0.33, false).rotation.z = Math.PI / 2
  blush(head, 0.25, -0.09, 0.2)

  return { tool, tail: undefined }
}

import { box, cyl, cone, lathe, tor, tube, turn, group } from '../geometry'
import type { MascotKit } from './kit'

export function otter({ C, T, body, head, put, orb, leg, arm, arms, torso, eyes, blush, smile }: MascotKit) {
  leg(C.otter, C.otterDark, 0.12, 0.18, 0.3)
  torso(C.white, 0.39)
  for (const [y, r] of [
    [0.42, 0.4],
    [0.55, 0.405],
    [0.68, 0.39],
    [0.81, 0.345],
  ] as const) {
    const t = turn(put(tor(r, 0.032), T, body, 0, y, 0, false), Math.PI / 2)
    t.scale.z = 0.9
  }
  const k1 = put(cone(0.22, 0.24, 3), T, body, 0, 0.98, 0.24)
  turn(k1, 0.3, 0, Math.PI).scale.z = 0.35
  orb(C.gold, body, 0, 1.04, 0.3, 0.05)
  put(
    tube(
      [
        [-0.3, 1.05, 0.12],
        [0, 0.78, 0.42],
        [0.36, 0.48, 0.26],
      ],
      0.028,
    ),
    C.leather,
    body,
  )
  put(
    tube(
      [
        [-0.3, 1.05, 0.12],
        [-0.1, 0.9, -0.36],
        [0.36, 0.48, 0.1],
      ],
      0.028,
    ),
    C.leather,
    body,
  )
  put(box(0.14, 0.28, 0.34), C.leather, body, 0.46, 0.4, 0.16)
  arm(C.white, C.otter, 0.37, 1.0, 0.095)
  const tool = group(arms[1]!, 0, -0.42, 0.18)
  put(box(0.32, 0.24, 0.28), C.paper, tool)
  put(box(0.06, 0.25, 0.29), T, tool, 0, 0, 0, false)
  orb(C.otter, head, 0, 0.12, 0, 0.5, 0.41, 0.45)
  for (const k of [-1, 1]) {
    orb(C.otterDark, head, k * 0.45, 0.25, -0.06, 0.1)
    orb(C.cream, head, k * 0.12, -0.03, 0.4, 0.16, 0.13, 0.13, false)
    for (const j of [-1, 0, 1])
      turn(
        put(cyl(0.007, 0.007, 0.3, 5), C.ink, head, k * 0.36, -0.03 + j * 0.06, 0.42, false),
        0,
        k * 0.4,
        Math.PI / 2 + k * j * 0.22,
      )
  }
  orb(C.cream, head, 0, -0.13, 0.28, 0.24, 0.16, 0.2, false)
  orb(C.ink, head, 0, 0.07, 0.51, 0.09, 0.06, 0.05)
  smile(head, -0.07, 0.52, 0.06)
  eyes(head, 0.22, 0.16, 0.4, 0.075)
  blush(head, 0.35, 0.02, 0.34)
  const cap = group(head, 0.03, 0.46, 0.02)
  turn(cap, -0.1, 0, -0.14)
  put(cyl(0.32, 0.3, 0.13, 28), C.navy, cap)
  put(
    lathe([
      [0.3, 0.05],
      [0.42, 0.13],
      [0.4, 0.22],
      [0.2, 0.27],
      [0.001, 0.27],
    ]),
    C.white,
    cap,
  )
  const visor = put(cyl(0.34, 0.36, 0.03, 28), C.ink, cap, 0, -0.07, 0.13)
  visor.scale.z = 0.75
  orb(C.gold, cap, 0, 0.03, 0.32, 0.07, 0.07, 0.03)
  const tail = group(body, 0, 0.36, -0.3)
  turn(
    put(
      lathe([
        [0.001, -0.04],
        [0.16, 0.04],
        [0.13, 0.4],
        [0.07, 0.72],
        [0.001, 0.84],
      ]),
      C.otterDark,
      tail,
    ),
    -1.5,
  )

  return { tool, tail }
}

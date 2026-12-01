import { expect, it } from 'vitest'
import { advanceFlake, capDepth, flakeRadius, growCap, windAt } from './snow-model'

it('garde le vent dans [-1, 1] et pousse les flocons avec lui', () => {
  for (let t = 0; t < 100; t += 0.5) expect(Math.abs(windAt(t))).toBeLessThanOrEqual(1)
  const flake = { x: 0.5, y: 0.1, depth: 1, phase: 0 }
  advanceFlake(flake, 1, 1)
  expect(flake.x).toBeGreaterThan(0.5)
  expect(flake.y).toBeGreaterThan(0.1)
})

it('rapproche les flocons proches : plus gros que les lointains', () => {
  expect(flakeRadius(1)).toBeGreaterThan(flakeRadius(0))
})

it('accumule la neige sur les tuiles sans dépasser aux bords, avec une croissance bornée', () => {
  expect(capDepth(100, 100, 400, 1)).toBe(0)
  expect(capDepth(250, 100, 400, 0)).toBe(0)
  expect(capDepth(250, 100, 400, 1)).toBeGreaterThan(0)
  expect(growCap(0.99, 100)).toBe(1)
})

import { expect, it } from 'vitest'
import { advanceFlake, capDepth, flakeRadius, growCap, tilesInFrame, windAt } from './snow-model'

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

it('ne garde que les tuiles visibles du cadre et les convertit en pixels du canevas', () => {
  const frame = { left: 100, right: 500, top: 50, bottom: 250, width: 400, height: 200 }
  const tile = { left: 140, right: 300, top: 90, width: 160 }
  expect(tilesInFrame(frame, [tile, { ...tile, top: 400 }, { ...tile, width: 20 }], 800, 400, 40)).toEqual([
    { left: 80, right: 400, top: 80 },
  ])
  const beside = [{ ...tile, left: 520, right: 700 }, { ...tile, left: -200, right: 80 }]
  expect(tilesInFrame(frame, beside, 800, 400, 40), 'tuiles hors du cadre horizontalement').toEqual([])
  expect(tilesInFrame({ ...frame, width: 0 }, [tile], 800, 400, 40)).toEqual([])
})

import { expect, it } from 'vitest'
import { createPainter, type Frame } from './effect-painters'

const TILE_TOP = 123
const FRAME_SECONDS = 60
const DEFAULT_INTENSITY = 60

// Un contexte qui enregistre les points de départ des tracés.
function recordingContext() {
  const starts: [number, number][] = []
  const ctx = new Proxy({}, {
    get: (_, name) => (name === 'moveTo' ? (x: number, y: number) => starts.push([x, y]) : () => undefined),
    set: () => true,
  }) as unknown as CanvasRenderingContext2D
  return { ctx, starts }
}

it('la neige tombe sans poser de tas sur le haut des tuiles', () => {
  const { ctx, starts } = recordingContext()
  // Les anciens appelants fournissaient encore les tuiles : elles doivent rester sans effet.
  const frame = { elapsed: FRAME_SECONDS, seconds: FRAME_SECONDS, wind: 0, tiles: [{ left: 0, right: 400, top: TILE_TOP }] } as Frame
  createPainter('snow', DEFAULT_INTENSITY)(ctx, frame)
  expect(starts.filter(([, y]) => y === TILE_TOP + 2)).toEqual([])
})

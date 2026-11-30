import { describe, expect, it } from 'vitest'
import { placeAgentPins } from './pin-layout'

describe('étiquettes des agents de la ville', () => {
  it('écarte les agents des étiquettes fixes des bâtiments', () => {
    const building = { left: 30, top: 8, width: 80, height: 16 }
    const [agent] = placeAgentPins([{ x: 65, y: 29, width: 60, height: 20 }], 160, 100, [building])
    expect(agent).toMatchObject({ left: 35, top: 28 })
  })

  it('décale les étiquettes voisines et garde chaque bouton dans la scène', () => {
    const candidates = [
      { x: 35, y: 23, width: 70, height: 20 },
      { x: 45, y: 24, width: 64, height: 20 },
      { x: 162, y: 23, width: 60, height: 20 },
    ]
    const [first, second, distant] = placeAgentPins(candidates, 180, 100)
    expect(first).toMatchObject({ left: 0, top: 3 })
    expect(second!.top).toBeGreaterThan(first!.top + 20)
    expect(second!.top + 20).toBeLessThanOrEqual(100)
    expect(distant).toMatchObject({ left: 120, top: 3 })
  })
})

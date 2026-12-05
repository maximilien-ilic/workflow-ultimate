import { expect, it } from 'vitest'
import { creditLevel, exhaustedUntil, type AgentCredits, type QuotaWindow } from './credits'

const window = (usedPercent: number, resetsAt: number | null = null): QuotaWindow => ({ usedPercent, resetsAt, windowMinutes: 300 })
const known = (...windows: QuotaWindow[]): AgentCredits => ({ agent: 'codex', status: 'known', windows, checkedAt: 1 })

it('classe le niveau sur la fenêtre la plus consommée', () => {
  expect(creditLevel([window(10), window(40)])).toBe('sufficient')
  expect(creditLevel([window(10), window(85)])).toBe('low')
  expect(creditLevel([window(10), window(100)])).toBe('exhausted')
})

it("donne l'heure de renouvellement des seules fenêtres épuisées", () => {
  expect(exhaustedUntil(known(window(100, 5_000), window(30, 9_000)))).toBe(5_000)
  expect(exhaustedUntil(known(window(100, 5_000), window(100, 9_000)))).toBe(9_000)
})

it("ne devine pas une heure quand le quota n'est pas épuisé ou inconnu", () => {
  expect(exhaustedUntil(known(window(50, 5_000)))).toBeNull()
  expect(exhaustedUntil(known(window(100, null)))).toBeNull()
  expect(exhaustedUntil({ agent: 'claude-code', status: 'unknown', reason: 'x', checkedAt: null })).toBeNull()
})

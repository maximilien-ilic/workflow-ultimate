import { expect, it } from 'vitest'
import { parseLocalDateTime, windowLabel } from './automation-format'

it('nomme les fenêtres de quota', () => {
  expect(windowLabel({ usedPercent: 1, resetsAt: null, windowMinutes: 300 })).toBe('5 h')
  expect(windowLabel({ usedPercent: 1, resetsAt: null, windowMinutes: 10_080 })).toBe('7 j')
  expect(windowLabel({ usedPercent: 1, resetsAt: null, windowMinutes: 45 })).toBe('45 min')
  expect(windowLabel({ usedPercent: 1, resetsAt: null, windowMinutes: null })).toBe('Fenêtre')
})

it('lit une date locale saisie, ou NaN si vide', () => {
  expect(parseLocalDateTime('2026-12-02T14:30')).toBe(new Date(2026, 11, 2, 14, 30).getTime())
  expect(parseLocalDateTime('')).toBeNaN()
})

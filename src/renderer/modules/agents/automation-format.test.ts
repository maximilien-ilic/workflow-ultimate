import { expect, it } from 'vitest'
import type { ScheduledPrompt } from '../../../shared/schedule'
import { durationLabel, executionLabel, isRunning, parseLocalDateTime, windowLabel } from './automation-format'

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

const run = (fields: Partial<ScheduledPrompt>): ScheduledPrompt => ({
  id: 1, sessionId: 's', kind: 'prompt', prompt: 'go', runAt: 1, createdAt: 0, state: 'sent', detail: null,
  startedAt: 1, endedAt: null, result: null, ...fields,
})

it('nomme l’état d’une exécution programmée, en cours ou finie', () => {
  expect(isRunning(run({}))).toBe(true)
  expect(executionLabel(run({}))).toBe('En cours')
  expect(executionLabel(run({ endedAt: 2, result: 'done' }))).toBe('Terminé')
  expect(executionLabel(run({ endedAt: 2, result: 'interrupted' }))).toBe('Interrompu')
  expect(executionLabel(run({ startedAt: null }))).toBe('Envoyé') // envoi antérieur à l'historique
  expect(isRunning(run({ startedAt: null }))).toBe(false)
  expect(executionLabel(run({ state: 'pending', startedAt: null }))).toBe('En attente')
})

it('donne la durée d’une exécution en secondes puis en minutes', () => {
  expect(durationLabel(1_000, 13_400)).toBe('12 s')
  expect(durationLabel(0, 150_000)).toBe('3 min')
})

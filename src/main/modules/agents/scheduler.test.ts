import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDatabase } from '../shell/db'
import { migrations } from '../shell/migrations'
import { createScheduler, LATENCY_TOLERANCE_MS } from './scheduler'

let dir: string
let db: DatabaseSync
let START: number
const send = vi.fn()
const onChange = vi.fn()
const make = () => createScheduler(db, { send, now: Date.now, onChange })
const session = 'c0a80101-0000-4000-8000-000000000001'

beforeEach(() => {
  vi.useFakeTimers()
  START = Date.now()
  send.mockReset().mockResolvedValue(undefined)
  onChange.mockReset()
  dir = mkdtempSync(join(tmpdir(), 'wu-scheduler-'))
  db = openDatabase(join(dir, 'app.db'), migrations)
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'claude-code', '/w', 'done', 1, 1)").run(session)
})
afterEach(() => {
  vi.useRealTimers()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const states = (scheduler: ReturnType<typeof make>) => scheduler.list().map((item) => item.state)

it('envoie le prompt à l’heure prévue, une seule fois', async () => {
  const scheduler = make()
  scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'go', runAt: START + 5000 })
  await advance(4999)
  expect(send).not.toHaveBeenCalled()
  await advance(1)
  expect(send).toHaveBeenCalledExactlyOnceWith(session, 'go', 'prompt', START)
  await advance(60_000)
  expect(send).toHaveBeenCalledTimes(1)
  expect(states(scheduler)).toEqual(['sent'])
})

it('note l’échec sans réessayer', async () => {
  send.mockRejectedValue(new Error('agent occupé'))
  const scheduler = make()
  scheduler.add({ sessionId: session, kind: 'resume', prompt: 'continue', runAt: START + 10 })
  await advance(10)
  expect(scheduler.list()[0]).toMatchObject({ state: 'failed', detail: 'agent occupé' })
  await advance(60_000)
  expect(send).toHaveBeenCalledTimes(1)
})

it('signale manquée une heure franchie très en retard au lieu de l’envoyer', async () => {
  const scheduler = make()
  scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'go', runAt: START + 1000 })
  vi.setSystemTime(START + 1000 + LATENCY_TOLERANCE_MS + 1) // la machine dort : l'horloge saute, le timer part au réveil
  await advance(1000)
  expect(send).not.toHaveBeenCalled()
  expect(scheduler.list()[0]).toMatchObject({ state: 'missed', detail: expect.stringContaining('en veille') })
})

it('signale manqué un réveil de veille même à l’intérieur de la tolérance de latence', async () => {
  const scheduler = make()
  scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'veille', runAt: START + 1000 })
  vi.setSystemTime(START + 3000) // veille de 3 s (< 5 s de latence tolérée) : l'horloge monotone ne l'a pas comptée
  await advance(1000)
  expect(send).not.toHaveBeenCalled()
  expect(scheduler.list()[0]).toMatchObject({ prompt: 'veille', state: 'missed', detail: expect.stringContaining('veille') })
})

it('envoie quand l’horloge murale et l’horloge monotone avancent ensemble', async () => {
  const scheduler = make()
  scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'normal', runAt: START + 4000 })
  await advance(4000)
  expect(send).toHaveBeenCalledExactlyOnceWith(session, 'normal', 'prompt', START)
  expect(scheduler.list()[0]).toMatchObject({ state: 'sent' })
})

it('à la réouverture, une heure égale à l’horloge est signalée manquée', () => {
  const first = make()
  first.add({ sessionId: session, kind: 'prompt', prompt: 'pile', runAt: START + 100 })
  first.close()
  vi.setSystemTime(START + 100)
  const second = make()
  second.start()
  expect(second.list()[0]).toMatchObject({ state: 'missed' })
})

it('au démarrage, signale manquées les heures passées appli fermée et réarme les autres', async () => {
  const first = make()
  first.add({ sessionId: session, kind: 'prompt', prompt: 'passé', runAt: START + 100 })
  first.add({ sessionId: session, kind: 'prompt', prompt: 'futur', runAt: START + 10_000 })
  first.close()
  vi.setSystemTime(START + 5000)
  const second = make()
  second.start()
  expect(second.list().map(({ prompt, state }) => [prompt, state])).toEqual([['futur', 'pending'], ['passé', 'missed']])
  expect(second.list()[1]!.detail).toContain('fermée')
  await advance(5000)
  expect(send).toHaveBeenCalledExactlyOnceWith(session, 'futur', 'prompt', START)
})

it('annule un envoi en attente', async () => {
  const scheduler = make()
  const { id } = scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'go', runAt: START + 100 })
  scheduler.cancel(id)
  await advance(1000)
  expect(send).not.toHaveBeenCalled()
  expect(states(scheduler)).toEqual(['cancelled'])
})

it('refuse une heure passée, une session inconnue et une seconde reprise', () => {
  const scheduler = make()
  expect(() => scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'x', runAt: START })).toThrow(/passée/)
  expect(() => scheduler.add({ sessionId: 'inconnue', kind: 'prompt', prompt: 'x', runAt: START + 1 })).toThrow(/inconnue/)
  scheduler.add({ sessionId: session, kind: 'resume', prompt: 'continue', runAt: START + 1 })
  expect(() => scheduler.add({ sessionId: session, kind: 'resume', prompt: 'continue', runAt: START + 2 })).toThrow(/déjà programmée/)
})

it('se réarme au-delà du plafond des timers', async () => {
  const scheduler = make()
  const month = 30 * 24 * 3_600_000
  scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'go', runAt: START + month })
  await advance(month - 1)
  expect(send).not.toHaveBeenCalled()
  await advance(1)
  expect(send).toHaveBeenCalledOnce()
})

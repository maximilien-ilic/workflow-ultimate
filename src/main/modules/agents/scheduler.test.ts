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
const interrupt = vi.fn()
const make = () => createScheduler(db, { send, interrupt, now: Date.now, onChange })
const session = 'c0a80101-0000-4000-8000-000000000001'

beforeEach(() => {
  vi.useFakeTimers()
  START = Date.now()
  send.mockReset().mockResolvedValue(undefined)
  onChange.mockReset()
  interrupt.mockReset().mockResolvedValue(undefined)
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

it('liste tous les envois en attente au-delà du plafond de l’historique', () => {
  const scheduler = make()
  const recent = scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'Annulé', runAt: START + 1 })
  scheduler.cancel(recent.id)
  const pending = Array.from({ length: 51 }, (_, index) =>
    scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'Suite', runAt: START + index + 10 }),
  )

  expect(scheduler.list()).toEqual([...pending, { ...recent, state: 'cancelled' }])
})

it('garde visible une exécution active ancienne puis la traite comme close', async () => {
  const scheduler = make()
  const active = scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'Long', runAt: START + 1 })
  await advance(1)
  for (let index = 0; index < 50; index++) {
    scheduler.cancel(scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'Clos', runAt: START + 1000 }).id)
  }

  expect(scheduler.list()).toHaveLength(51)
  expect(scheduler.list().some((item) => item.id === active.id)).toBe(true)
  scheduler.finish(session, 'done')
  expect(scheduler.list()).toHaveLength(50)
  expect(scheduler.list().some((item) => item.id === active.id)).toBe(false)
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

it('marque manqué un envoi dont l’heure tombe pendant la veille, même de quelques millisecondes', async () => {
  const scheduler = make()
  scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'veille', runAt: START + 1000 })
  vi.setSystemTime(START + 900)
  scheduler.suspend()
  vi.setSystemTime(START + 1400) // veille de 500 ms qui franchit l'échéance
  scheduler.resume()
  await advance(5000)
  expect(send).not.toHaveBeenCalled()
  expect(scheduler.list()[0]).toMatchObject({ state: 'missed', detail: expect.stringContaining('veille') })
})

it('garde un envoi dont l’échéance tombe après une veille courte, et le réarme', async () => {
  const scheduler = make()
  scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'garde', runAt: START + 10_000 })
  vi.setSystemTime(START + 1000)
  scheduler.suspend()
  vi.setSystemTime(START + 4000) // veille de 3 s terminée bien avant l'échéance
  scheduler.resume()
  expect(scheduler.list()[0]).toMatchObject({ state: 'pending' })
  await advance(6000)
  expect(send).toHaveBeenCalledExactlyOnceWith(session, 'garde', 'prompt', START)
})

it('un minuteur arrivé à échéance entre suspend et resume n’envoie rien', async () => {
  const scheduler = make()
  scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'échu', runAt: START + 1000 })
  scheduler.suspend()
  await advance(2000) // le minuteur arrive à échéance avant l'arrêt effectif de la machine
  expect(send).not.toHaveBeenCalled()
  scheduler.resume()
  await advance(5000)
  expect(send).not.toHaveBeenCalled()
  expect(scheduler.list()[0]).toMatchObject({ state: 'missed', detail: expect.stringContaining('veille') })
})

it('ne réarme pas un envoi déjà engagé quand la machine se réveille', async () => {
  let finish: () => void = () => {}
  send.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve }))
  const scheduler = make()
  scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'engagé', runAt: START + 1000 })
  await advance(1000) // l'envoi commence, sa promesse reste ouverte
  expect(send).toHaveBeenCalledOnce()
  scheduler.suspend()
  scheduler.resume()
  await advance(5000)
  expect(send).toHaveBeenCalledOnce()
  finish()
  await advance(0)
  expect(scheduler.list()[0]).toMatchObject({ state: 'sent' })
})

it('ne réessaie pas un envoi dont la confirmation est interrompue par la fermeture', async () => {
  let finish: () => void = () => {}
  send.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve }))
  const first = make()
  first.add({ sessionId: session, kind: 'prompt', prompt: 'engagé', runAt: START + 1000 })
  await advance(1000)
  first.close()
  expect(first.list()[0]).toMatchObject({ state: 'failed', detail: expect.stringContaining('confirmation') })

  vi.setSystemTime(START + 500)
  const second = make()
  second.start()
  finish()
  await advance(1000)
  expect(send).toHaveBeenCalledOnce()
  expect(states(second)).toEqual(['failed'])
})

it('n’arme pas un nouvel envoi pendant la veille, mais l’arme au réveil', async () => {
  const scheduler = make()
  scheduler.suspend()
  scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'pendant', runAt: START + 1000 })
  await advance(500)
  expect(send).not.toHaveBeenCalled()
  scheduler.resume()
  await advance(1000)
  expect(send).toHaveBeenCalledExactlyOnceWith(session, 'pendant', 'prompt', START)
})

it('un réveil sans veille signalée ne change rien', async () => {
  const scheduler = make()
  scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'normal', runAt: START + 4000 })
  scheduler.resume()
  await advance(4000)
  expect(send).toHaveBeenCalledOnce()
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

it.each([
  { kind: 'prompt', outcome: { state: 'sent', detail: null } },
  { kind: 'resume', outcome: { state: 'failed', detail: 'PTY fermé' } },
] as const)('refuse une annulation pendant la confirmation de $kind', async ({ kind, outcome }) => {
  let confirm!: () => void
  let refuse!: (error: Error) => void
  send.mockImplementationOnce(() => new Promise<void>((resolve, reject) => {
    confirm = resolve
    refuse = reject
  }))
  const scheduler = make()
  const { id } = scheduler.add({ sessionId: session, kind, prompt: 'Suite', runAt: START + 100 })
  await advance(100)
  expect(send).toHaveBeenCalledOnce()

  expect(() => scheduler.cancel(id)).toThrow(/trop tard/)
  expect(states(scheduler)).toEqual(['pending'])
  if (outcome.detail) refuse(new Error(outcome.detail))
  else confirm()
  await advance(0)
  expect(scheduler.list()[0]).toMatchObject(outcome)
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

it('enregistre le début de l’envoi puis la fin et le résultat du tour de l’agent', async () => {
  const scheduler = make()
  scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'go', runAt: START + 100 })
  await advance(100)
  expect(scheduler.list()[0]).toMatchObject({ state: 'sent', startedAt: START + 100, endedAt: null, result: null })
  await advance(400)
  scheduler.finish(session, 'error')
  expect(scheduler.list()[0]).toMatchObject({ startedAt: START + 100, endedAt: START + 500, result: 'error' })
  onChange.mockClear()
  scheduler.finish(session, 'done') // un tour suivant ne réécrit pas le résultat et ne notifie rien
  expect(scheduler.list()[0]).toMatchObject({ endedAt: START + 500, result: 'error' })
  expect(onChange).not.toHaveBeenCalled()
})

it('date le début et la fin d’un envoi échoué, sans résultat d’agent', async () => {
  send.mockRejectedValueOnce(new Error('PTY fermé'))
  const scheduler = make()
  scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'go', runAt: START + 100 })
  await advance(100)
  expect(scheduler.list()[0]).toMatchObject({ state: 'failed', startedAt: START + 100, endedAt: START + 100, result: null })
})

it('note interrompue une exécution seulement quand le tour de l’agent finit après Échap', async () => {
  const scheduler = make()
  const { id } = scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'long', runAt: START + 100 })
  await advance(100)
  await scheduler.interrupt(id)
  expect(interrupt).toHaveBeenCalledExactlyOnceWith(session)
  expect(scheduler.list()[0]).toMatchObject({ state: 'sent', endedAt: null, result: null })
  await advance(200)
  scheduler.finish(session, 'done')
  expect(scheduler.list()[0]).toMatchObject({ state: 'sent', endedAt: START + 300, result: 'interrupted' })
})

it('laisse en cours une exécution dont l’agent ignore Échap', async () => {
  const scheduler = make()
  const { id } = scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'long', runAt: START + 100 })
  await advance(100)
  await scheduler.interrupt(id)
  await advance(60_000)
  expect(scheduler.list()[0]).toMatchObject({ state: 'sent', endedAt: null, result: null })
})

it('annuler ne touche pas une exécution en cours, et interrompre refuse un envoi en attente', async () => {
  const scheduler = make()
  const { id } = scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'long', runAt: START + 100 })
  const later = scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'plus tard', runAt: START + 60_000 })
  await advance(100)
  scheduler.cancel(id)
  expect(interrupt).not.toHaveBeenCalled()
  expect(scheduler.list().find((item) => item.id === id)).toMatchObject({ state: 'sent', endedAt: null })
  await expect(scheduler.interrupt(later.id)).rejects.toThrow(/Aucune exécution en cours/)
})

it('sans Échap écrit, la fin du tour garde son vrai résultat', async () => {
  interrupt.mockRejectedValueOnce(new Error('Session fermée'))
  const scheduler = make()
  const { id } = scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'long', runAt: START + 100 })
  await advance(100)
  await expect(scheduler.interrupt(id)).rejects.toThrow('Session fermée')
  scheduler.finish(session, 'done')
  expect(scheduler.list()[0]).toMatchObject({ result: 'done' })
})

it('au démarrage, clôt comme interrompue une exécution laissée en cours par la fermeture', async () => {
  const first = make()
  first.add({ sessionId: session, kind: 'prompt', prompt: 'long', runAt: START + 100 })
  await advance(100)
  first.close()
  await advance(50)
  make().start()
  expect(make().list()[0]).toMatchObject({ state: 'sent', endedAt: START + 150, result: 'interrupted', detail: expect.stringMatching(/fermée/) })
})

it('clôt l’exécution dont le tour finit avant la confirmation de l’envoi', async () => {
  let confirm!: () => void
  send.mockImplementationOnce(() => new Promise<void>((resolve) => { confirm = resolve }))
  const scheduler = make()
  scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'court', runAt: START + 100 })
  await advance(100)
  scheduler.finish(session, 'done')
  confirm()
  await advance(0)
  expect(scheduler.list()[0]).toMatchObject({ state: 'sent', endedAt: START + 100, result: 'done' })
})

it('note interrompue une fin de tour arrivée avant l’accusé d’écriture réussi, sans suivi résiduel', async () => {
  let confirm: () => void = () => {}
  interrupt.mockReturnValueOnce(new Promise<void>((resolve) => { confirm = resolve }))
  const scheduler = make()
  const { id } = scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'long', runAt: START + 100 })
  await advance(100)
  const pending = scheduler.interrupt(id)
  scheduler.finish(session, 'done')
  expect(scheduler.list()[0]).toMatchObject({ endedAt: null, result: null })
  confirm()
  await pending
  expect(scheduler.list()[0]).toMatchObject({ endedAt: START + 100, result: 'interrupted' })
  scheduler.finish(session, 'error')
  expect(scheduler.list()[0]).toMatchObject({ result: 'interrupted' })
})

it('garde le vrai résultat d’une fin de tour arrivée avant le refus d’écriture', async () => {
  let refuse: (error: Error) => void = () => {}
  interrupt.mockReturnValueOnce(new Promise<void>((_, reject) => { refuse = reject }))
  const scheduler = make()
  const { id } = scheduler.add({ sessionId: session, kind: 'prompt', prompt: 'long', runAt: START + 100 })
  await advance(100)
  const pending = scheduler.interrupt(id)
  const rejected = expect(pending).rejects.toThrow('Session fermée')
  scheduler.finish(session, 'error')
  refuse(new Error('Session fermée'))
  await rejected
  expect(scheduler.list()[0]).toMatchObject({ result: 'error' })
})

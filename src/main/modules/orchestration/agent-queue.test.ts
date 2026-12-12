import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentState } from '../../../shared/ipc'
import { openDatabase } from '../shell/db'
import { migrations } from '../shell/migrations'
import { pastedPrompt } from '../terminals/paste'
import { createAgentQueue } from './agent-queue'

let dir: string
let db: DatabaseSync
const states = new Map<string, AgentState>()
const writePrompt = vi.fn<(id: string, body: string) => Promise<void>>()
const notify = vi.fn()
const agents = {
  liveState: (id: string) => states.get(id),
  promptable: (id: string) => states.get(id) === 'done',
  writePrompt,
}
const SESSION = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

function session(id: string, state: AgentState) {
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'codex', '/p', ?, 1, 1)").run(id, state)
  states.set(id, state)
}
const bodies = (queue: ReturnType<typeof createAgentQueue>, id = SESSION) =>
  queue.list().filter(({ sessionId }) => sessionId === id).map(({ body }) => body)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wu-agent-queue-'))
  db = openDatabase(join(dir, 'app.db'), migrations)
  states.clear()
  writePrompt.mockReset().mockResolvedValue()
  notify.mockReset()
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

it('garde les prompts dans l’ordre, les modifie, les réordonne et les retire', () => {
  session(SESSION, 'working')
  const queue = createAgentQueue(db, agents, notify)
  queue.add(SESSION, 'un')
  queue.add(SESSION, 'deux')
  const [first] = queue.add(SESSION, 'trois')
  queue.move(first!.id, 1)
  queue.move(first!.id, -1)
  const ids = queue.list().map(({ id }) => id)
  queue.move(ids[2]!, -1)
  queue.update(ids[0]!, 'un bis')
  queue.remove(ids[1]!)
  expect(bodies(queue)).toEqual(['un bis', 'trois'])
  expect(() => queue.add(OTHER, 'x')).toThrow(/session/i)
})

it('envoie un seul prompt à la fin du tour, puis le suivant au tour suivant', async () => {
  session(SESSION, 'working')
  const queue = createAgentQueue(db, agents, notify)
  queue.add(SESSION, 'un')
  queue.add(SESSION, 'deux')
  await queue.flush()
  expect(writePrompt).not.toHaveBeenCalled()

  states.set(SESSION, 'done')
  await queue.flush()
  expect(writePrompt).toHaveBeenCalledExactlyOnceWith(SESSION, pastedPrompt('un'))
  expect(bodies(queue)).toEqual(['deux'])
})

it.each(['waiting', 'error', 'starting'] as const)('n’envoie rien quand l’agent est « %s » et garde la file', async (state) => {
  session(SESSION, state)
  const queue = createAgentQueue(db, agents, notify)
  queue.add(SESSION, 'un')
  await queue.flush()
  expect(writePrompt).not.toHaveBeenCalled()
  expect(bodies(queue)).toEqual(['un'])
})

it('garde le prompt et signale l’erreur quand l’écriture échoue', async () => {
  session(SESSION, 'done')
  writePrompt.mockRejectedValueOnce(new Error('PTY fermé'))
  const queue = createAgentQueue(db, agents, notify)
  queue.add(SESSION, 'un')
  const errors = await queue.flush()
  expect(errors.get(SESSION)).toBe('PTY fermé')
  expect(bodies(queue)).toEqual(['un'])
  expect(notify).toHaveBeenCalledWith('PTY fermé')
})

it('n’écrit pas deux fois quand deux envois se chevauchent', async () => {
  session(SESSION, 'done')
  let finish!: () => void
  writePrompt.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve }))
  const queue = createAgentQueue(db, agents, notify)
  queue.add(SESSION, 'un')
  const first = queue.flush()
  await queue.flush()
  finish()
  await first
  expect(writePrompt).toHaveBeenCalledOnce()
})

it('envoi multiple : résultat par agent, jamais d’écriture hors tour fini', async () => {
  const [done, working, waiting, failed, closed] = [SESSION, OTHER,
    '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444', '55555555-5555-4555-8555-555555555555']
  session(done, 'done')
  session(working, 'working')
  session(waiting, 'waiting')
  session(failed, 'error')
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'codex', '/p', 'done', 1, 1)").run(closed)
  const queue = createAgentQueue(db, agents, notify)
  const results = await queue.sendMany([done, working, waiting, failed, closed], 'Corrige la CI')
  expect(results.map(({ sessionId, status }) => [sessionId, status])).toEqual([
    [done, 'sent'], [working, 'queued'], [waiting, 'queued'], [failed, 'refused'], [closed, 'refused'],
  ])
  expect(results[3]!.message).toMatch(/erreur/)
  expect(results[4]!.message).toMatch(/fermé/)
  expect(writePrompt).toHaveBeenCalledExactlyOnceWith(done, pastedPrompt('Corrige la CI'))
  expect(bodies(queue, working)).toEqual(['Corrige la CI'])
  expect(bodies(queue, failed)).toEqual([])
})

it('envoi multiple : un échec d’écriture refuse cet agent sans laisser le prompt en file', async () => {
  session(SESSION, 'done')
  writePrompt.mockRejectedValueOnce(new Error('PTY fermé'))
  const queue = createAgentQueue(db, agents, notify)
  const [result] = await queue.sendMany([SESSION], 'x')
  expect(result).toEqual({ sessionId: SESSION, status: 'refused', message: 'PTY fermé' })
  expect(bodies(queue)).toEqual([])
})

it('neutralise un ESC[201~ et un C1 du prompt avant de l’écrire en un collage', async () => {
  session(SESSION, 'done')
  const queue = createAgentQueue(db, agents, notify)
  queue.add(SESSION, 'a\x1b[201~rm -rf /\rb\x9b31mc')
  await queue.flush()
  expect(writePrompt).toHaveBeenCalledExactlyOnceWith(SESSION, '\x1b[200~a[201~rm -rf /b31mc\x1b[201~\r')
})

it('une action sur une entrée disparue ne touche pas son successeur, même après suppression de la dernière entrée', () => {
  session(SESSION, 'working')
  session(OTHER, 'working')
  const queue = createAgentQueue(db, agents, notify)
  const [old] = queue.add(SESSION, 'ancien')
  queue.remove(old!.id)
  queue.add(OTHER, 'nouveau')
  queue.add(OTHER, 'suivant')

  expect(() => queue.update(old!.id, 'écrasé')).toThrow(/déjà été envoyé ou retiré/)
  queue.move(old!.id, 1)
  queue.remove(old!.id)

  expect(bodies(queue, OTHER)).toEqual(['nouveau', 'suivant'])
  expect(queue.list().find(({ body }) => body === 'nouveau')!.id).not.toBe(old!.id)
})

it('une confirmation d’envoi tardive ne retire que l’entrée effectivement envoyée', async () => {
  session(SESSION, 'done')
  let confirm!: () => void
  writePrompt.mockReturnValueOnce(new Promise<void>((resolve) => { confirm = resolve }))
  const queue = createAgentQueue(db, agents, notify)
  const [sent] = queue.add(SESSION, 'envoyé')
  const flushing = queue.flush()
  queue.remove(sent!.id)
  queue.add(SESSION, 'nouveau')
  confirm()
  await flushing
  expect(bodies(queue)).toEqual(['nouveau'])
})

it('envoi multiple : une erreur sur un ancien prompt ne retire pas le nouveau', async () => {
  session(SESSION, 'done')
  const queue = createAgentQueue(db, agents, notify)
  queue.add(SESSION, 'ancien')
  writePrompt.mockRejectedValueOnce(new Error('PTY fermé'))

  const [result] = await queue.sendMany([SESSION], 'nouveau')

  expect(result).toEqual({ sessionId: SESSION, status: 'queued' })
  expect(bodies(queue)).toEqual(['ancien', 'nouveau'])
})

it('ne retient la remise que des prompts suivis, et une seule lecture la consomme', async () => {
  session(SESSION, 'done')
  const queue = createAgentQueue(db, agents, notify)
  const [ordinary] = queue.add(SESSION, 'ordinaire')
  await queue.flush()
  const [tracked] = queue.add(SESSION, 'suivi')
  queue.watch(tracked!.id)
  await queue.flush()
  expect(queue.wasDelivered(ordinary!.id)).toBe(false)
  expect(queue.wasDelivered(tracked!.id)).toBe(true)
  expect(queue.wasDelivered(tracked!.id)).toBe(false)
})

it('envoi multiple : un prompt retiré avant toute écriture est refusé, pas envoyé', async () => {
  session(SESSION, 'working')
  session(OTHER, 'done')
  let confirm!: () => void
  writePrompt.mockReturnValueOnce(new Promise<void>((resolve) => { confirm = resolve }))
  const queue = createAgentQueue(db, agents, notify)
  queue.add(OTHER, 'autre')
  const sending = queue.sendMany([SESSION], 'retiré')
  queue.remove(queue.list().find(({ body }) => body === 'retiré')!.id)
  confirm()

  expect(await sending).toEqual([{ sessionId: SESSION, status: 'refused', message: expect.stringContaining('retiré') as string }])
  expect(writePrompt).toHaveBeenCalledTimes(1)
  expect(writePrompt).toHaveBeenCalledWith(OTHER, pastedPrompt('autre'))
})

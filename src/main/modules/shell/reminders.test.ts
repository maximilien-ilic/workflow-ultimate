import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentSession } from '../../../shared/ipc'
import { defaultReminders, DEFAULT_STALL_MINUTES, DEFAULT_WAITING_MINUTES, type RemindersSettings } from '../../../shared/reminders'
import { openDatabase } from './db'
import { migrations } from './migrations'
import { createReminders, type Reminder } from './reminders'

const MINUTE_MS = 60_000
const PROJECT = '5d0a2f5e-4c7a-4f0e-9d0c-6f1a8f1c2b11'

let dir: string
let db: DatabaseSync
let now = 0
let settings: RemindersSettings
let focused: boolean
const delivered: Reminder[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wu-reminders-'))
  db = openDatabase(join(dir, 'app.db'), migrations)
  db.prepare("INSERT INTO projects (id, name, path, git_dir, added_at) VALUES (?, 'p', '/p', '/p/.git', 1)").run(PROJECT)
  now = 1_000_000_000
  settings = defaultReminders
  focused = false
  delivered.length = 0
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const start = () => createReminders({ db, settings: () => settings, canNotify: () => !focused, deliver: (reminder) => delivered.push(reminder), now: () => now })
const doing = (count: number) => {
  for (let i = 0; i < count; i++) db.prepare("INSERT INTO tasks (project_id, title, body, status) VALUES (?, 't', '', 'doing')").run(PROJECT)
}
const waiting = (id: string, at = now): AgentSession =>
  ({ id, agent: 'codex', cwd: '/w/projet', state: 'waiting', terminalId: `t-${id}`, updatedAt: at })

// Le temps passe minute par minute : un saut plus long entre deux vérifications compte comme une veille.
const advance = (reminders: { tick: () => void }, minutes: number) => {
  for (let minute = 0; minute < minutes; minute++) {
    now += MINUTE_MS
    reminders.tick()
  }
}

it('rappelle un agent qui attend une réponse depuis trop longtemps, une seule fois', () => {
  const reminders = start()
  const session = waiting('a')
  reminders.observe(session)
  advance(reminders, DEFAULT_WAITING_MINUTES - 1)
  expect(delivered).toEqual([])
  advance(reminders, 1)
  expect(delivered).toEqual([{ kind: 'waiting', session, minutes: DEFAULT_WAITING_MINUTES }])
  advance(reminders, 1)
  expect(delivered).toHaveLength(1)
})

it("n'ajoute pas de rappel quand l'agent a répondu entre-temps ou reste attendu par une répétition d'événement", () => {
  const reminders = start()
  reminders.observe(waiting('a'))
  advance(reminders, 5)
  reminders.observe(waiting('a', now))
  reminders.observe(waiting('b', now))
  reminders.observe({ ...waiting('b'), state: 'working' })
  advance(reminders, 5)
  expect(delivered.map((reminder) => reminder.kind === 'waiting' && reminder.session.id)).toEqual(['a'])
})

it('rappelle quand rien n’avance sur les quêtes en cours, puis seulement après une nouvelle avancée', () => {
  doing(2)
  const reminders = start()
  advance(reminders, DEFAULT_STALL_MINUTES)
  expect(delivered).toEqual([{ kind: 'stalled', quests: 2, minutes: DEFAULT_STALL_MINUTES }])
  advance(reminders, DEFAULT_STALL_MINUTES)
  expect(delivered).toHaveLength(1)

  db.prepare("INSERT INTO activity_log (at, kind, subject) VALUES (?, 'done', 'agent')").run(now)
  advance(reminders, DEFAULT_STALL_MINUTES)
  expect(delivered).toHaveLength(2)
})

it("une session qui change d'état compte comme une avancée, et sans quête en cours rien n'est rappelé", () => {
  const reminders = start()
  advance(reminders, 2 * DEFAULT_STALL_MINUTES)
  expect(delivered).toEqual([])

  doing(1)
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('s', 'codex', '/w', 'working', 1, ?)").run(now - MINUTE_MS)
  reminders.tick()
  expect(delivered).toEqual([])
})

it('respecte les délais réglés, la désactivation et la fenêtre au premier plan', () => {
  doing(1)
  const reminders = start()
  settings = { enabled: true, stallMinutes: 5, waitingMinutes: 2 }
  reminders.observe(waiting('a'))
  focused = true
  advance(reminders, 3)
  expect(delivered).toEqual([])
  focused = false
  settings = { ...settings, enabled: false }
  advance(reminders, 1)
  expect(delivered).toEqual([])

  settings = { ...settings, enabled: true }
  advance(reminders, 1)
  expect(delivered.map(({ kind }) => kind)).toEqual(['waiting', 'stalled'])
})

it("la veille ne compte pas : au réveil les délais repartent, sans faux « rien n'avance »", () => {
  doing(1)
  const reminders = start()
  const session = waiting('a')
  reminders.observe(session)
  now += 540 * MINUTE_MS
  reminders.resume()
  reminders.tick()
  expect(delivered).toEqual([])
  advance(reminders, DEFAULT_WAITING_MINUTES)
  expect(delivered).toEqual([{ kind: 'waiting', session, minutes: DEFAULT_WAITING_MINUTES }])
  advance(reminders, DEFAULT_STALL_MINUTES - DEFAULT_WAITING_MINUTES)
  expect(delivered.at(-1)).toEqual({ kind: 'stalled', quests: 1, minutes: DEFAULT_STALL_MINUTES })
})

it("un saut d'horloge entre deux vérifications est traité comme un réveil", () => {
  doing(1)
  const reminders = start()
  reminders.tick()
  now += 3 * DEFAULT_STALL_MINUTES * MINUTE_MS
  reminders.tick()
  expect(delivered).toEqual([])
  advance(reminders, DEFAULT_STALL_MINUTES - 1)
  expect(delivered).toEqual([])
  advance(reminders, 1)
  expect(delivered).toEqual([{ kind: 'stalled', quests: 1, minutes: DEFAULT_STALL_MINUTES }])
})

const BACKWARD_MINUTES = 60

it("après un recul de l'horloge, l'attente d'un agent repart au moment de la correction, et le rappel reste unique", () => {
  const reminders = start()
  const session = waiting('a')
  reminders.observe(session)
  advance(reminders, 5)
  now -= BACKWARD_MINUTES * MINUTE_MS
  reminders.tick()
  advance(reminders, DEFAULT_WAITING_MINUTES - 1)
  expect(delivered).toEqual([])
  advance(reminders, 1)
  expect(delivered).toEqual([{ kind: 'waiting', session, minutes: DEFAULT_WAITING_MINUTES }])
  advance(reminders, 2 * BACKWARD_MINUTES)
  expect(delivered).toHaveLength(1)
})

it("après un recul de l'horloge, les horodatages encore dans le futur ne retardent pas « rien n'avance » et ne le répètent pas", () => {
  doing(1)
  const reminders = start()
  advance(reminders, 5)
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('s', 'codex', '/p', 'done', 1, ?)").run(now)
  reminders.tick()
  now -= BACKWARD_MINUTES * MINUTE_MS
  reminders.tick()
  advance(reminders, DEFAULT_STALL_MINUTES - 1)
  expect(delivered).toEqual([])
  advance(reminders, 1)
  expect(delivered).toEqual([{ kind: 'stalled', quests: 1, minutes: DEFAULT_STALL_MINUTES }])
  advance(reminders, 2 * BACKWARD_MINUTES)
  expect(delivered).toHaveLength(1)
})

it("un recul de l'horloge pendant que la fenêtre a le focus compte dès la correction, pas dès la perte du focus", () => {
  const reminders = start()
  const session = waiting('a')
  reminders.observe(session)
  advance(reminders, 5)
  focused = true
  now -= BACKWARD_MINUTES * MINUTE_MS
  reminders.tick()
  advance(reminders, 20)
  expect(delivered).toEqual([])
  focused = false
  reminders.tick()
  expect(delivered).toEqual([{ kind: 'waiting', session, minutes: 20 }])
  advance(reminders, 2 * BACKWARD_MINUTES)
  expect(delivered).toHaveLength(1)
})

it("un horodatage SQLite d'avant un recul d'horloge, vu pendant que la fenêtre a le focus, n'allonge pas « rien n'avance »", () => {
  doing(1)
  const reminders = start()
  advance(reminders, 5)
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('s', 'codex', '/p', 'done', 1, ?)").run(now)
  focused = true
  now -= BACKWARD_MINUTES * MINUTE_MS
  reminders.tick()
  advance(reminders, DEFAULT_STALL_MINUTES + 5)
  focused = false
  reminders.tick()
  expect(delivered).toEqual([{ kind: 'stalled', quests: 1, minutes: DEFAULT_STALL_MINUTES + 5 }])
  advance(reminders, 2 * BACKWARD_MINUTES)
  expect(delivered).toHaveLength(1)
})

it("un agent qui travaille compte comme une avancée : pas de rappel « rien n'avance » tant qu'il travaille", () => {
  doing(1)
  const reminders = start()
  reminders.observe({ ...waiting('w'), state: 'working' })
  advance(reminders, 2 * DEFAULT_STALL_MINUTES)
  expect(delivered).toEqual([])
  reminders.observe({ ...waiting('w'), state: 'done' })
  advance(reminders, DEFAULT_STALL_MINUTES - 1)
  expect(delivered).toEqual([])
  advance(reminders, 1)
  expect(delivered).toEqual([{ kind: 'stalled', quests: 1, minutes: DEFAULT_STALL_MINUTES }])
})

it('une erreur de lecture ne remonte pas hors de la vérification', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  settings = undefined as never
  start().tick()
  expect(warn).toHaveBeenCalled()
  warn.mockRestore()
})

it('relance la vérification à intervalle fixe', async () => {
  vi.useFakeTimers()
  const { startReminders, CHECK_INTERVAL_MS } = await import('./reminders')
  const tick = vi.fn()
  const stop = startReminders({ tick })
  vi.advanceTimersByTime(CHECK_INTERVAL_MS * 2)
  expect(tick).toHaveBeenCalledTimes(2)
  stop()
  vi.advanceTimersByTime(CHECK_INTERVAL_MS)
  expect(tick).toHaveBeenCalledTimes(2)
  vi.useRealTimers()
})

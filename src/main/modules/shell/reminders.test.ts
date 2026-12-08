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

it('rappelle un agent qui attend une réponse depuis trop longtemps, une seule fois', () => {
  const reminders = start()
  const session = waiting('a')
  reminders.observe(session)
  now += (DEFAULT_WAITING_MINUTES - 1) * MINUTE_MS
  reminders.tick()
  expect(delivered).toEqual([])
  now += MINUTE_MS
  reminders.tick()
  expect(delivered).toEqual([{ kind: 'waiting', session, minutes: DEFAULT_WAITING_MINUTES }])
  now += MINUTE_MS
  reminders.tick()
  expect(delivered).toHaveLength(1)
})

it("n'ajoute pas de rappel quand l'agent a répondu entre-temps ou reste attendu par une répétition d'événement", () => {
  const reminders = start()
  reminders.observe(waiting('a'))
  now += 5 * MINUTE_MS
  reminders.observe(waiting('a', now))
  reminders.observe(waiting('b', now))
  reminders.observe({ ...waiting('b'), state: 'working' })
  now += 5 * MINUTE_MS
  reminders.tick()
  expect(delivered.map((reminder) => reminder.kind === 'waiting' && reminder.session.id)).toEqual(['a'])
})

it('rappelle quand rien n’avance sur les quêtes en cours, puis seulement après une nouvelle avancée', () => {
  doing(2)
  const reminders = start()
  now += DEFAULT_STALL_MINUTES * MINUTE_MS
  reminders.tick()
  expect(delivered).toEqual([{ kind: 'stalled', quests: 2, minutes: DEFAULT_STALL_MINUTES }])
  now += DEFAULT_STALL_MINUTES * MINUTE_MS
  reminders.tick()
  expect(delivered).toHaveLength(1)

  db.prepare("INSERT INTO activity_log (at, kind, subject) VALUES (?, 'done', 'agent')").run(now)
  now += DEFAULT_STALL_MINUTES * MINUTE_MS
  reminders.tick()
  expect(delivered).toHaveLength(2)
})

it("une session qui change d'état compte comme une avancée, et sans quête en cours rien n'est rappelé", () => {
  const reminders = start()
  now += 2 * DEFAULT_STALL_MINUTES * MINUTE_MS
  reminders.tick()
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
  now += 3 * MINUTE_MS
  focused = true
  reminders.tick()
  expect(delivered).toEqual([])
  focused = false
  settings = { ...settings, enabled: false }
  reminders.tick()
  expect(delivered).toEqual([])

  settings = { ...settings, enabled: true }
  reminders.tick()
  expect(delivered.map(({ kind }) => kind)).toEqual(['waiting'])
  now += 2 * MINUTE_MS
  reminders.tick()
  expect(delivered.map(({ kind }) => kind)).toEqual(['waiting', 'stalled'])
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

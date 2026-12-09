import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { AgentSession } from '../../../shared/ipc'
import { openDatabase } from '../shell/db'
import { migrations } from '../shell/migrations'
import { createActivityLog } from './activity-log'

let dir: string
let db: DatabaseSync
let clock: number
beforeEach(() => {
  clock = 10_000_000_000
  dir = mkdtempSync(join(tmpdir(), 'wu-activity-'))
  db = openDatabase(join(dir, 'app.db'), migrations)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})
const session = (state: AgentSession['state']): AgentSession =>
  ({ id: 's', agent: 'codex', cwd: '/home/u/projet-x', state, terminalId: null, updatedAt: 1 })
const make = () => createActivityLog(db, () => clock)

it('résume questions, fins et erreurs depuis l’heure demandée, du plus récent au plus ancien', () => {
  const log = make()
  log.recordSession(session('done'))
  clock += 1000
  log.recordSession(session('waiting'))
  log.recordSession(session('working'))
  log.recordSession(session('error'))
  const summary = log.summary(clock - 500)
  expect(summary.counts).toEqual({ question: 1, done: 0, error: 1, pr: 0, ci: 0 })
  expect(summary.items.map(({ kind, subject }) => [kind, subject])).toEqual([['error', 'projet-x'], ['question', 'projet-x']])
})

it('note une PR ouverte puis fusionnée et le résultat final de la CI, pas les répétitions', () => {
  const log = make()
  log.recordPullRequest('p', 'feat/1-x', { number: 4, state: 'OPEN', ci: 'pending' }, null)
  log.recordPullRequest('p', 'feat/1-x', { number: 4, state: 'OPEN', ci: 'fail' }, { number: 4, state: 'OPEN', ci: 'pending' })
  log.recordPullRequest('p', 'feat/1-x', { number: 4, state: 'OPEN', ci: 'fail' }, { number: 4, state: 'OPEN', ci: 'fail' })
  log.recordPullRequest('p', 'feat/1-x', { number: 4, state: 'MERGED', ci: 'pass' }, { number: 4, state: 'OPEN', ci: 'fail' })
  log.recordPullRequest('p', 'feat/1-x', undefined, null)
  const { counts, items } = log.summary(0)
  expect(counts).toMatchObject({ pr: 2, ci: 2 })
  expect(items.map(({ subject }) => subject)).toEqual([
    'CI verte sur la PR #4', 'PR #4 fusionnée (feat/1-x)', 'CI rouge sur la PR #4', 'PR #4 ouverte (feat/1-x)',
  ])
  expect(log.finished(0).map(({ projectId }) => projectId)).toEqual(['p', 'p'])
})

it('borne la liste affichée mais compte tout', () => {
  const log = make()
  for (let i = 0; i < 30; i++) log.recordSession(session('done'))
  const summary = log.summary(0)
  expect(summary.counts.done).toBe(30)
  expect(summary.items).toHaveLength(20)
})

it('oublie les événements de plus de sept jours', () => {
  make().recordSession(session('done'))
  clock += 8 * 24 * 3_600_000
  expect(make().summary(0).counts.done).toBe(0)
})

it('applique la rétention pendant l’exécution, sans attendre un redémarrage', () => {
  const log = make()
  log.recordSession(session('done'))
  clock += 8 * 24 * 3_600_000
  log.recordSession(session('error'))
  expect(log.summary(0).counts).toMatchObject({ done: 0, error: 1 })
})

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { recipeSteps, type RecipeStep } from '../../../shared/ipc'
import { openDatabase } from '../shell/db'
import { migrations } from '../shell/migrations'
import { createRecipes, type StepOutcome, type StepRunner } from './recipes'

const PROJECT = '11111111-1111-4111-8111-111111111111'
let dir: string
let db: DatabaseSync
const done: StepOutcome = { kind: 'done' }
const notify = vi.fn()
const runners = {} as Record<RecipeStep, ReturnType<typeof vi.fn<StepRunner<string>>>>

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wu-recipes-'))
  db = openDatabase(join(dir, 'app.db'), migrations)
  db.prepare("INSERT INTO projects (id, path, git_dir, name, added_at) VALUES (?, '/p', '/p/.git', 'p', 1)").run(PROJECT)
  for (const id of [1, 2]) db.prepare("INSERT INTO tasks (id, project_id, title, body, status) VALUES (?, ?, 'T', '', 'todo')").run(id, PROJECT)
  for (const step of recipeSteps) runners[step] = vi.fn<StepRunner<string>>().mockResolvedValue(done)
  notify.mockReset()
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const stopped = vi.fn()
const recipes = () => createRecipes<string>(db, runners, notify, stopped)
const only = (service: ReturnType<typeof recipes>) => service.list(PROJECT)[0]!

it('déroule les quatre étapes dans l’ordre puis s’arrête sans rien fusionner', async () => {
  const order: string[] = []
  for (const step of recipeSteps) runners[step].mockImplementation(async () => { order.push(step); return done })
  const service = recipes()
  service.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, 'fenêtre')
  await service.idle()
  expect(order).toEqual(['worktree', 'agent', 'tests', 'pr'])
  expect(recipeSteps.at(-1)).toBe('pr')
  expect(only(service)).toMatchObject({ status: 'done', step: 'pr' })
  expect(runners.pr).toHaveBeenCalledWith(expect.objectContaining({ taskId: 1 }), expect.any(AbortSignal), 'fenêtre')
})

it('attend la fin de l’agent : l’étape est relancée à chaque tick jusqu’à ce qu’elle soit finie', async () => {
  runners.agent.mockResolvedValueOnce({ kind: 'waiting', detail: 'L’agent travaille' }).mockResolvedValueOnce(done)
  const service = recipes()
  service.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, 'w')
  await service.idle()
  expect(only(service)).toMatchObject({ status: 'running', step: 'agent', detail: 'L’agent travaille' })
  expect(runners.tests).not.toHaveBeenCalled()
  service.tick()
  await service.idle()
  expect(only(service)).toMatchObject({ status: 'done' })
})

it('une étape en échec arrête la recette et la reprise relance cette étape seulement', async () => {
  runners.tests.mockResolvedValueOnce({ kind: 'failed', detail: '2 tests en échec' })
  const service = recipes()
  service.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, 'w')
  await service.idle()
  expect(only(service)).toMatchObject({ status: 'failed', step: 'tests', detail: '2 tests en échec' })
  expect(runners.pr).not.toHaveBeenCalled()
  service.resume(only(service).id, 'w')
  await service.idle()
  expect(runners.worktree).toHaveBeenCalledOnce()
  expect(runners.tests).toHaveBeenCalledTimes(2)
  expect(only(service)).toMatchObject({ status: 'done' })
})

it('une étape qui lève une exception devient un échec visible', async () => {
  runners.worktree.mockRejectedValueOnce(new Error('Branche déjà prise'))
  const service = recipes()
  service.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, 'w')
  await service.idle()
  expect(only(service)).toMatchObject({ status: 'failed', step: 'worktree', detail: 'Branche déjà prise' })
})

it('l’arrêt interrompt l’étape en cours, ignore son résultat et la reprise repart de cette étape', async () => {
  let signal!: AbortSignal
  let finish!: (outcome: StepOutcome) => void
  runners.tests.mockImplementationOnce((_run, abort) => {
    signal = abort
    return new Promise((resolve) => { finish = resolve })
  })
  const service = recipes()
  service.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, 'w')
  await vi.waitFor(() => expect(signal).toBeDefined())
  service.stop(only(service).id)
  expect(signal.aborted).toBe(true)
  expect(only(service)).toMatchObject({ status: 'stopped', step: 'tests' })
  finish(done)
  await service.idle()
  expect(only(service)).toMatchObject({ status: 'stopped', step: 'tests' })
  expect(runners.pr).not.toHaveBeenCalled()
  service.resume(only(service).id, 'w')
  await service.idle()
  expect(only(service)).toMatchObject({ status: 'done' })
})

it('refuse une deuxième recette active sur la même tâche mais en permet une après la fin', async () => {
  runners.agent.mockResolvedValue({ kind: 'waiting' })
  const service = recipes()
  service.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, 'w')
  await service.idle()
  expect(() => service.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, 'w')).toThrow(/déjà/)
  service.start({ projectId: PROJECT, taskId: 2, agent: 'codex' }, 'w')
  await service.idle()
  expect(service.list(PROJECT)).toHaveLength(2)
})

it('au redémarrage, une recette en cours est marquée arrêtée et reste reprenable', async () => {
  runners.agent.mockResolvedValue({ kind: 'waiting' })
  const first = recipes()
  first.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, 'w')
  await first.idle()
  const service = recipes()
  service.recoverInterrupted()
  expect(only(service)).toMatchObject({ status: 'stopped', step: 'agent', detail: expect.stringMatching(/redémarrage/) })
  runners.agent.mockResolvedValue(done)
  service.resume(only(service).id, 'w')
  await service.idle()
  expect(only(service).status).toBe('done')
})

it('enregistre la branche, le worktree et la PR produits par les étapes', async () => {
  runners.worktree.mockResolvedValue({ kind: 'done', patch: { branch: 'feat/1-x', worktreePath: '/w' } })
  runners.pr.mockResolvedValue({ kind: 'done', patch: { prUrl: 'https://github.com/o/r/pull/3' } })
  const service = recipes()
  service.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, 'w')
  await service.idle()
  expect(only(service)).toMatchObject({ branch: 'feat/1-x', prUrl: 'https://github.com/o/r/pull/3' })
  expect(runners.tests).toHaveBeenCalledWith(expect.objectContaining({ worktreePath: '/w' }), expect.anything(), 'w')
})

it('refuse une tâche qui n’appartient pas au projet', () => {
  expect(() => recipes().start({ projectId: PROJECT, taskId: 99, agent: 'codex' }, 'w')).toThrow(/inconnue/)
})

it('un échec avec retour en arrière repart de l’étape demandée, et l’arrêt prévient les étapes', async () => {
  runners.tests.mockResolvedValueOnce({ kind: 'failed', detail: 'Worktree remplacé', rewind: 'worktree' })
  const service = recipes()
  service.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, 'w')
  await service.idle()
  expect(only(service)).toMatchObject({ status: 'failed', step: 'worktree', detail: 'Worktree remplacé' })
  service.resume(only(service).id, 'w')
  await service.idle()
  expect(runners.worktree).toHaveBeenCalledTimes(2)
  expect(only(service).status).toBe('done')
})

it('l’arrêt d’une recette en cours appelle le nettoyage de son étape, pas celui d’une recette déjà arrêtée', async () => {
  runners.agent.mockResolvedValue({ kind: 'waiting', detail: 'En file' })
  const service = recipes()
  service.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, 'w')
  await service.idle()
  service.stop(only(service).id)
  service.stop(only(service).id)
  expect(stopped).toHaveBeenCalledOnce()
  expect(stopped).toHaveBeenCalledWith(expect.objectContaining({ step: 'agent' }))
})

it('le sondage ne réécrit pas un état d’attente inchangé', async () => {
  runners.agent.mockResolvedValue({ kind: 'waiting', detail: 'L’agent travaille.' })
  const service = recipes()
  service.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, 'w')
  await service.idle()
  notify.mockClear()
  service.tick()
  await service.idle()
  expect(notify).not.toHaveBeenCalled()
})

it('la fermeture interrompt les étapes en cours et n’en relance plus', async () => {
  let signal!: AbortSignal
  runners.tests.mockImplementationOnce((_run, abort) => {
    signal = abort
    return new Promise(() => {})
  })
  const service = recipes()
  service.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, 'w')
  await vi.waitFor(() => expect(signal).toBeDefined())
  service.close()
  expect(signal.aborted).toBe(true)
  service.tick()
  expect(runners.tests).toHaveBeenCalledTimes(1)
  // Toujours « en cours » en base : le prochain démarrage la marque interrompue et reprenable.
  expect(only(service)).toMatchObject({ status: 'running', step: 'tests' })
})

import { beforeEach, expect, it, vi } from 'vitest'
import type { AgentState } from '../../../shared/ipc'
import { createTaskQueue } from './queue'
import { createStepRunners, TEST_OUTPUT_TAIL, type RecipeEnv } from './recipe-steps'
import type { RecipeState } from './recipes'

const run: RecipeState = {
  id: 1, projectId: 'p', taskId: 7, agent: 'codex', step: 'agent', status: 'running', detail: '',
  branch: 'feat/7-x', worktreePath: '/w', prUrl: null,
}
const signal = new AbortController().signal
let session: string | null
let state: AgentState | undefined
let queued: boolean
let open: boolean
let revision: string | null
const env = {
  prepareWorktree: vi.fn(),
  taskSession: () => session,
  agentState: () => state,
  isOpen: () => open,
  unresumableCodex: () => false,
  isQueued: () => queued,
  revision: async () => revision,
  dispatchFailure: vi.fn(),
  enqueue: vi.fn(),
  cancelDispatch: vi.fn(),
  checkWorktree: vi.fn(),
  runTests: vi.fn(),
  openPullRequest: vi.fn(),
} satisfies RecipeEnv
const { runners, stopped } = createStepRunners(env)
const owner = {} as never

beforeEach(() => {
  session = null
  state = undefined
  queued = false
  open = true
  revision = 'abc'
  for (const fn of [env.prepareWorktree, env.dispatchFailure, env.enqueue, env.cancelDispatch, env.checkWorktree, env.runTests, env.openPullRequest]) fn.mockReset()
})

it('prépare le worktree et enregistre branche et chemin', async () => {
  env.prepareWorktree.mockResolvedValue({ branch: 'feat/7-x', path: '/w' })
  await expect(runners.worktree(run, signal, owner)).resolves.toEqual({
    kind: 'done', patch: { branch: 'feat/7-x', worktreePath: '/w' },
  })
})

it('étape agent : met en file une seule fois, puis suit l’état jusqu’à la fin du tour', async () => {
  await expect(runners.agent(run, signal, owner)).resolves.toMatchObject({ kind: 'waiting' })
  expect(env.enqueue).toHaveBeenCalledOnce()
  queued = true
  await runners.agent(run, signal, owner)
  expect(env.enqueue).toHaveBeenCalledOnce()

  session = 's'
  queued = false
  state = 'working'
  await expect(runners.agent(run, signal, owner)).resolves.toMatchObject({ kind: 'waiting', detail: expect.stringMatching(/travaille/) })
  state = 'waiting'
  await expect(runners.agent(run, signal, owner)).resolves.toMatchObject({ kind: 'waiting', detail: expect.stringMatching(/répond/) })
  state = 'error'
  await expect(runners.agent(run, signal, owner)).resolves.toMatchObject({ kind: 'failed' })
  state = 'done'
  await expect(runners.agent(run, signal, owner)).resolves.toEqual({ kind: 'done' })
})

it('étape agent : une session non terminée sans agent vivant demande une récupération explicite', async () => {
  session = 's'
  open = false
  for (state of ['starting', 'working', 'waiting'] as const) {
    await expect(runners.agent(run, signal, owner)).resolves.toMatchObject({ kind: 'failed', detail: expect.stringMatching(/rouvrez/) })
  }
  expect(env.enqueue).not.toHaveBeenCalled()
  state = 'done'
  await expect(runners.agent(run, signal, owner)).resolves.toEqual({ kind: 'done' })
  state = 'working'
  open = true
  await expect(runners.agent(run, signal, owner)).resolves.toMatchObject({ kind: 'waiting' })
})

it('récupère un premier tour Codex perdu seulement après confirmation et un seul lancement', async () => {
  const localEnv = { ...env, unresumableCodex: () => true }
  const { runners } = createStepRunners(localEnv)
  session = 'codex-perdu'
  state = 'working'
  open = false
  const outcome = await runners.agent(run, signal, owner)
  expect(outcome).toMatchObject({ kind: 'failed', detail: expect.stringMatching(/nouvelle session.*worktree/) })
  expect(env.enqueue).not.toHaveBeenCalled()

  const resumed = { ...run, detail: outcome.detail! }
  await expect(runners.agent(resumed, signal, owner)).resolves.toMatchObject({ kind: 'waiting' })
  queued = true
  await expect(runners.agent({ ...run, detail: '' }, signal, owner)).resolves.toMatchObject({ kind: 'waiting' })
  expect(env.enqueue).toHaveBeenCalledExactlyOnceWith(resumed, owner, 'codex-perdu')
})

it('étape agent : un lancement refusé fait échouer la recette puis la reprise remet en file', async () => {
  await runners.agent(run, signal, owner)
  env.dispatchFailure.mockReturnValue('PTY absent')
  await expect(runners.agent(run, signal, owner)).resolves.toEqual({ kind: 'failed', detail: 'PTY absent' })
  await runners.agent(run, signal, owner)
  expect(env.enqueue).toHaveBeenCalledTimes(2)
})

it('étape tests : réussite, ou échec avec la fin de la sortie', async () => {
  env.runTests.mockResolvedValueOnce({ ok: true, output: '' })
  await expect(runners.tests(run, signal, owner)).resolves.toMatchObject({ kind: 'done' })
  env.runTests.mockResolvedValueOnce({ ok: false, output: `début\n${'x'.repeat(TEST_OUTPUT_TAIL)}FIN` })
  const failed = await runners.tests(run, signal, owner)
  expect(failed).toMatchObject({ kind: 'failed' })
  expect((failed as { detail: string }).detail).toMatch(/FIN$/)
  expect((failed as { detail: string }).detail).not.toContain('début')
  await expect(runners.tests({ ...run, worktreePath: null }, signal, owner)).resolves.toMatchObject({ kind: 'failed' })
})

it('ne conserve aucune validation si le worktree est sale avant les tests ou change pendant', async () => {
  revision = null
  env.runTests.mockResolvedValue({ ok: true, output: '' })
  await expect(runners.tests(run, signal, owner)).resolves.toMatchObject({ kind: 'failed' })
  expect(env.runTests).not.toHaveBeenCalled()

  revision = 'abc'
  env.runTests.mockImplementationOnce(async () => {
    revision = null
    return { ok: true, output: '' }
  })
  await expect(runners.tests(run, signal, owner)).resolves.toMatchObject({ kind: 'failed' })

  revision = 'abc'
  await expect(runners.pr(run, signal, owner)).resolves.toMatchObject({ kind: 'failed', rewind: 'tests' })
  expect(env.openPullRequest).not.toHaveBeenCalled()
})

it('étape PR : ouvre la PR et garde son lien, sans jamais la fusionner', async () => {
  env.runTests.mockResolvedValue({ ok: true, output: '' })
  await runners.tests(run, signal, owner)
  env.openPullRequest.mockResolvedValue({ url: 'https://github.com/o/r/pull/9' })
  await expect(runners.pr(run, signal, owner)).resolves.toEqual({
    kind: 'done', patch: { prUrl: 'https://github.com/o/r/pull/9' },
  })
  expect(env.openPullRequest).toHaveBeenCalledWith(run, 'abc', signal)
  expect(Object.keys(env)).not.toContain('merge')
})

it('étape PR : une révision changée depuis les tests, ou jamais testée dans cette instance, renvoie aux tests avant tout push', async () => {
  const fresh = { ...run, id: 99 }
  const rewound = { kind: 'failed', detail: expect.stringMatching(/tests/), rewind: 'tests' }
  await expect(runners.pr(fresh, signal, owner)).resolves.toMatchObject(rewound)

  env.runTests.mockResolvedValue({ ok: true, output: '' })
  await runners.tests(fresh, signal, owner)
  revision = 'def'
  await expect(runners.pr(fresh, signal, owner)).resolves.toMatchObject(rewound)
  expect(env.openPullRequest).not.toHaveBeenCalled()

  await runners.tests(fresh, signal, owner)
  env.openPullRequest.mockResolvedValue({ url: 'u' })
  await expect(runners.pr(fresh, signal, owner)).resolves.toMatchObject({ kind: 'done' })
})

it('tests et PR revérifient le worktree : s’il a changé, rien ne tourne et la recette repart du worktree', async () => {
  env.checkWorktree.mockRejectedValue(new Error('Worktree remplacé'))
  const expected = { kind: 'failed', detail: 'Worktree remplacé', rewind: 'worktree' }
  await expect(runners.tests(run, signal, owner)).resolves.toEqual(expected)
  await expect(runners.pr(run, signal, owner)).resolves.toEqual(expected)
  await expect(runners.tests({ ...run, branch: null }, signal, owner)).resolves.toMatchObject({ rewind: 'worktree' })
  expect(env.runTests).not.toHaveBeenCalled()
  expect(env.openPullRequest).not.toHaveBeenCalled()
})

it('arrêter une recette qui attend une place annule son envoi : l’agent ne part pas quand la place se libère', async () => {
  const waitingRun = { ...run, id: 2 }
  let active = 3
  const launch = vi.fn().mockResolvedValue(true)
  const queue = createTaskQueue(() => active < 3, vi.fn())
  env.enqueue.mockImplementation(() => queue.enqueue({ id: 7, projectId: 'p', title: 'T', agent: 'codex' }, launch))
  env.cancelDispatch.mockImplementation((id: number) => queue.cancel(id))
  await runners.agent(waitingRun, signal, owner)
  await queue.drain()
  expect(queue.has(7)).toBe(true)

  stopped(waitingRun)
  active = 0
  await queue.drain()
  expect(launch).not.toHaveBeenCalled()
  // La reprise remet l'envoi en file au lieu de conclure à un lancement refusé.
  await expect(runners.agent(waitingRun, signal, owner)).resolves.toMatchObject({ kind: 'waiting' })
  expect(env.enqueue).toHaveBeenCalledTimes(2)
  stopped({ ...waitingRun, step: 'tests' })
  expect(env.cancelDispatch).toHaveBeenCalledOnce()
})

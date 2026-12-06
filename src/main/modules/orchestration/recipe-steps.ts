import type { WebContents } from 'electron'
import type { AgentState, RecipeStep } from '../../../shared/ipc'
import type { RecipeState, StepOutcome, StepRunner } from './recipes'

export const TEST_OUTPUT_TAIL = 2000
const AGENT_ERROR = 'L’agent est en erreur : corrigez-le puis reprenez la recette.'
const UNKNOWN_WORKTREE = 'Worktree inconnu : la recette repart de l’étape du worktree.'
const AGENT_LOST = 'La session de l’agent n’est plus ouverte : rouvrez-la depuis les sessions reprenables, puis reprenez la recette.'
const CODEX_LOST = 'La session Codex n’a pas d’identifiant de reprise. Reprenez la recette pour lancer une nouvelle session dans le même worktree.'
const UNCOMMITTED = 'Des changements ne sont pas commités : commitez-les dans la vue Revue, puis reprenez la recette.'
const NOT_TESTED = 'La révision à publier n’a pas été validée par les tests : la recette repart de l’étape des tests.'
const LAUNCH_FAILED = 'Le lancement de l’agent a échoué.'

// Tout ce que les étapes demandent au reste de l'appli. Il n'y a volontairement aucune fusion ici.
export type RecipeEnv = {
  prepareWorktree(run: RecipeState): Promise<{ branch: string; path: string }>
  taskSession(taskId: number): string | null
  agentState(sessionId: string): AgentState | undefined
  // Vrai si le PTY de la session tourne dans cette instance de l'appli.
  isOpen(sessionId: string): boolean
  unresumableCodex(sessionId: string): boolean
  isQueued(taskId: number): boolean
  // Révision (HEAD) du worktree : identifie ce que les tests ont validé.
  revision(worktreePath: string): Promise<string | null>
  dispatchFailure(run: RecipeState): string | undefined
  enqueue(run: RecipeState, owner: WebContents, recovery?: string): void
  // Retire de la file des tâches un lancement qui attend encore une place.
  cancelDispatch(taskId: number): void
  // Lève une erreur si le worktree mémorisé n'est plus celui du projet sur la branche attendue.
  checkWorktree(run: RecipeState): Promise<void>
  runTests(worktreePath: string, signal: AbortSignal): Promise<{ ok: boolean; output: string }>
  openPullRequest(run: RecipeState, revision: string, signal: AbortSignal): Promise<{ url: string } | null>
}

const failed = (detail: string): StepOutcome => ({ kind: 'failed', detail })
const waiting = (detail: string): StepOutcome => ({ kind: 'waiting', detail })

export function createStepRunners(env: RecipeEnv) {
  // Recettes dont l'envoi à la file des tâches est en cours : un lancement refusé ne repart qu'à la reprise.
  const enqueued = new Map<number, string | null>()
  // Révision validée par les tests, par recette. Perdue au redémarrage : la recette retestera avant de publier.
  const tested = new Map<number, string>()

  function dispatchAgent(run: RecipeState, owner: WebContents, recovery?: string): StepOutcome {
    if (env.isQueued(run.taskId)) return waiting('Lancement de l’agent : en file d’attente.')
    if (enqueued.get(run.id) === (recovery ?? null)) {
      enqueued.delete(run.id)
      const detail = env.dispatchFailure(run) ?? LAUNCH_FAILED
      return failed(recovery ? `${CODEX_LOST} ${detail}` : detail)
    }
    env.enqueue(run, owner, recovery)
    enqueued.set(run.id, recovery ?? null)
    return waiting('Lancement de l’agent : en file d’attente.')
  }

  async function agent(run: RecipeState, _signal: AbortSignal, owner: WebContents): Promise<StepOutcome> {
    const session = env.taskSession(run.taskId)
    if (!session) return dispatchAgent(run, owner)
    const state = env.agentState(session)
    const open = env.isOpen(session)
    if (run.agent === 'codex' && !open && state !== 'done' && env.unresumableCodex(session)) {
      if (run.detail?.startsWith(CODEX_LOST) || enqueued.get(run.id) === session) return dispatchAgent(run, owner, session)
      enqueued.delete(run.id)
      return failed(CODEX_LOST)
    }
    enqueued.delete(run.id)
    if (state === 'done') return { kind: 'done' }
    if (state === 'error') return failed(AGENT_ERROR)
    if (!open) return failed(AGENT_LOST)
    if (state === 'waiting') return waiting('L’agent attend une réponse : répondez dans son terminal.')
    return waiting('L’agent travaille.')
  }

  // Worktree absent, remplacé ou sur une autre branche : on revient à l'étape qui le recrée.
  async function withWorktree(run: RecipeState, step: (path: string, branch: string) => Promise<StepOutcome>): Promise<StepOutcome> {
    if (!run.worktreePath || !run.branch) return { kind: 'failed', detail: UNKNOWN_WORKTREE, rewind: 'worktree' }
    try {
      await env.checkWorktree(run)
    } catch (error) {
      return { kind: 'failed', detail: (error as Error).message, rewind: 'worktree' }
    }
    return step(run.worktreePath, run.branch)
  }

  const runners: Record<RecipeStep, StepRunner<WebContents>> = {
    async worktree(run) {
      const { branch, path } = await env.prepareWorktree(run)
      return { kind: 'done', patch: { branch, worktreePath: path } }
    },
    agent,
    tests: (run, signal) => withWorktree(run, async (path) => {
      tested.delete(run.id)
      const revision = await env.revision(path)
      if (!revision) return failed(UNCOMMITTED)
      const { ok, output } = await env.runTests(path, signal)
      if (!ok) return failed(output.slice(-TEST_OUTPUT_TAIL).trim() || 'Les tests ont échoué.')
      if (revision !== await env.revision(path)) return failed(NOT_TESTED)
      tested.set(run.id, revision)
      return { kind: 'done', detail: 'Tests réussis.' }
    }),
    pr: (run, signal) => withWorktree(run, async (path) => {
      const rewind = { kind: 'failed', detail: NOT_TESTED, rewind: 'tests' } as const
      const revision = tested.get(run.id)
      if (!revision || revision !== await env.revision(path)) return rewind
      const result = await env.openPullRequest(run, revision, signal)
      if (!result) return rewind
      tested.delete(run.id)
      return { kind: 'done', patch: { prUrl: result.url } }
    }),
  }

  return {
    runners,
    // Arrêt demandé : l'agent ne doit pas partir plus tard, quand une place se libérera.
    stopped(run: RecipeState): void {
      if (run.step !== 'agent') return
      env.cancelDispatch(run.taskId)
      enqueued.delete(run.id)
    },
  }
}

import type { WebContents } from 'electron'
import type { AgentState, RecipeStep } from '../../../shared/ipc'
import type { RecipeState, StepOutcome, StepRunner } from './recipes'

export const TEST_OUTPUT_TAIL = 2000
const AGENT_ERROR = 'L’agent est en erreur : corrigez-le puis reprenez la recette.'
const LAUNCH_FAILED = 'Le lancement de l’agent a échoué.'

// Tout ce que les étapes demandent au reste de l'appli. Il n'y a volontairement aucune fusion ici.
export type RecipeEnv = {
  prepareWorktree(run: RecipeState): Promise<{ branch: string; path: string }>
  taskSession(taskId: number): string | null
  agentState(sessionId: string): AgentState | undefined
  isQueued(taskId: number): boolean
  dispatchFailure(run: RecipeState): string | undefined
  enqueue(run: RecipeState, owner: WebContents): void
  runTests(worktreePath: string, signal: AbortSignal): Promise<{ ok: boolean; output: string }>
  openPullRequest(worktreePath: string): Promise<{ url: string }>
}

const failed = (detail: string): StepOutcome => ({ kind: 'failed', detail })
const waiting = (detail: string): StepOutcome => ({ kind: 'waiting', detail })

export function createStepRunners(env: RecipeEnv): Record<RecipeStep, StepRunner<WebContents>> {
  // Recettes dont l'envoi à la file des tâches est en cours : un lancement refusé ne repart qu'à la reprise.
  const enqueued = new Set<number>()

  async function agent(run: RecipeState, _signal: AbortSignal, owner: WebContents): Promise<StepOutcome> {
    const session = env.taskSession(run.taskId)
    if (!session) {
      if (env.isQueued(run.taskId)) return waiting('Lancement de l’agent : en file d’attente.')
      if (!enqueued.has(run.id)) {
        enqueued.add(run.id)
        env.enqueue(run, owner)
        return waiting('Lancement de l’agent : en file d’attente.')
      }
      enqueued.delete(run.id)
      return failed(env.dispatchFailure(run) ?? LAUNCH_FAILED)
    }
    enqueued.delete(run.id)
    const state = env.agentState(session)
    if (state === 'done') return { kind: 'done' }
    if (state === 'error') return failed(AGENT_ERROR)
    if (state === 'waiting') return waiting('L’agent attend une réponse : répondez dans son terminal.')
    return waiting('L’agent travaille.')
  }

  return {
    async worktree(run) {
      const { branch, path } = await env.prepareWorktree(run)
      return { kind: 'done', patch: { branch, worktreePath: path } }
    },
    agent,
    async tests(run, signal) {
      if (!run.worktreePath) return failed('Worktree inconnu : reprenez la recette depuis l’étape du worktree.')
      const { ok, output } = await env.runTests(run.worktreePath, signal)
      return ok ? { kind: 'done', detail: 'Tests réussis.' } : failed(output.slice(-TEST_OUTPUT_TAIL).trim() || 'Les tests ont échoué.')
    },
    async pr(run) {
      if (!run.worktreePath) return failed('Worktree inconnu : reprenez la recette depuis l’étape du worktree.')
      const { url } = await env.openPullRequest(run.worktreePath)
      return { kind: 'done', patch: { prUrl: url } }
    },
  }
}

import type { DatabaseSync } from 'node:sqlite'
import type { AgentState, RecipeRun } from '../../../shared/ipc'
import { handle } from '../shell/ipc'
import type { AgentSessions } from '../agents/sessions'
import { createChangeFeed } from './change-feed'
import { checkWorktree, openPullRequest, revision, runTests } from './recipe-env'
import { createStepRunners } from './recipe-steps'
import { createRecipes, type RecipeState } from './recipes'
import { isUnresumableCodex, prepareTaskWorktree } from './task-dispatch'
import type { registerTaskHandlers } from './ipc'

type Tasks = Pick<ReturnType<typeof registerTaskHandlers>, 'enqueueDispatch' | 'isQueued' | 'cancelDispatch' | 'dispatchFailure'>
// shortcut: sondage toutes les 3 s tant qu'une recette attend l'agent ; un événement « agent fini » suffit si le coût se voit.
export const RECIPE_POLL_INTERVAL_MS = 3000

export function registerRecipes(db: DatabaseSync, agents: Pick<AgentSessions, 'isOpen' | 'onSlotAvailable'>, tasks: Tasks) {
  const feed = createChangeFeed()
  const taskSession = (taskId: number) =>
    (db.prepare('SELECT agent_session_id AS id FROM tasks WHERE id = ?').get(taskId) as { id: string | null } | undefined)?.id ?? null
  const { runners, stopped } = createStepRunners({
    prepareWorktree: ({ projectId, taskId, agent, branch }) =>
      prepareTaskWorktree(db, { projectId, id: taskId, agent }, agents.isOpen, branch),
    taskSession,
    agentState: (id) => (db.prepare('SELECT state FROM agent_sessions WHERE id = ?').get(id) as { state: AgentState } | undefined)?.state,
    isOpen: agents.isOpen,
    unresumableCodex: (id) => isUnresumableCodex(db, id),
    isQueued: tasks.isQueued,
    dispatchFailure: ({ projectId, taskId }) => tasks.dispatchFailure(projectId, taskId),
    enqueue: ({ projectId, taskId, agent, branch, worktreePath }, owner, sessionId) => {
      if (sessionId && (!branch || !worktreePath)) throw new Error('Worktree de la recette à récupérer introuvable.')
      const recovery = sessionId && branch && worktreePath ? { sessionId, branch, path: worktreePath } : undefined
      tasks.enqueueDispatch({ projectId, id: taskId, agent, recovery }, owner)
    },
    cancelDispatch: tasks.cancelDispatch,
    checkWorktree: (run) => checkWorktree(db, run),
    revision,
    runTests,
    openPullRequest: (run, testedRevision, signal) => openPullRequest(db, run, testedRevision, signal),
  })
  const recipes = createRecipes(db, runners, () => feed.publish({ topic: 'recipes' }), stopped)
  recipes.recoverInterrupted()
  const timer = setInterval(recipes.tick, RECIPE_POLL_INTERVAL_MS).unref()
  agents.onSlotAvailable(recipes.tick)

  const toRun = ({ id, taskId, agent, step, status, detail, branch, prUrl }: RecipeState): RecipeRun =>
    ({ id, taskId, agent, step, status, detail, branch, prUrl })
  const listOf = (projectId: string) => recipes.list(projectId).map(toRun)
  handle('recipes:list', ({ projectId }, { sender }) => {
    feed.observe(sender)
    return listOf(projectId)
  })
  handle('recipes:start', (request, { sender }) => {
    recipes.start(request, sender)
    return listOf(request.projectId)
  })
  handle('recipes:stop', ({ id }) => {
    recipes.stop(id)
    return listOf(projectOf(id))
  })
  handle('recipes:resume', ({ id }, { sender }) => {
    recipes.resume(id, sender)
    return listOf(projectOf(id))
  })
  function projectOf(id: number): string {
    return (db.prepare('SELECT project_id AS projectId FROM recipe_runs WHERE id = ?').get(id) as { projectId: string }).projectId
  }
  return {
    close() {
      clearInterval(timer)
      recipes.close()
    },
  }
}

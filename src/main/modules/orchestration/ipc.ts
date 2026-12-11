import type { DatabaseSync } from 'node:sqlite'
import type { WebContents } from 'electron'
import type { AgentSession, AgentState, TaskPullRequest } from '../../../shared/ipc'
import type { AgentSessions } from '../agents/sessions'
import { getProject } from '../projects/registry'
import { handle } from '../shell/ipc'
import { syncIssues } from './github-sync'
import { readMission, readMissionBoss } from './mission'
import { registerTaskQueue } from './queue-ipc'
import { createTaskDispatch, readDispatchTask, type DispatchRequest } from './task-dispatch'
import { readTaskProgress } from './task-progress'
import { createTaskTransitions, TASK_PR_POLL_INTERVAL_MS, type PullRequestChange } from './task-transitions'
import { createTasks } from './tasks'

export function registerTaskHandlers(
  db: DatabaseSync,
  agents: Pick<AgentSessions, 'start' | 'activeCount' | 'onSlotAvailable' | 'isOpen'>,
  onPullRequestMerged?: (projectId: string) => void,
  onPullRequestChange?: PullRequestChange,
) {
  const tasks = createTasks(db)
  const imports = new Map<string, Promise<void>>()
  const dispatch = createTaskDispatch(db, agents)
  const queue = registerTaskQueue(agents)
  const transitions = createTaskTransitions(db, queue.notify, onPullRequestMerged, onPullRequestChange)
  const refresh = () => void transitions.refresh()
  const timer = setInterval(refresh, TASK_PR_POLL_INTERVAL_MS).unref()
  refresh()
  // Chaque canal vérifie le projet puis renvoie tout son tableau : le renderer n'a qu'un état à remplacer.
  const listOf = (projectId: string) => {
    getProject(db, projectId)
    return tasks.list(projectId)
  }
  handle('mission:read', ({ projectId }) => readMission(getProject(db, projectId).path))
  handle('mission:boss', ({ projectId }) => readMissionBoss(getProject(db, projectId).path))
  handle('tasks:sessionTitles', ({ sessionIds }) => {
    const rows = db.prepare(
      'SELECT agent_session_id AS sessionId, title FROM tasks WHERE agent_session_id IN (SELECT value FROM json_each(?)) ORDER BY id',
    ).all(JSON.stringify(sessionIds)) as { sessionId: string; title: string }[]
    return Object.fromEntries(rows.map(({ sessionId, title }) => [sessionId, title]))
  })
  handle('tasks:cardDetails', async ({ projectId }) => {
    const { path } = getProject(db, projectId)
    const rows = db.prepare(`
      SELECT tasks.id, agent_branch AS branch, agent_sessions.id AS sessionId, agent AS kind, state, model,
             tasks.status AS taskStatus, pr_number AS prNumber, pr_ci AS prCi
      FROM tasks LEFT JOIN agent_sessions ON agent_sessions.id = tasks.agent_session_id
      WHERE project_id = ? AND (agent_branch IS NOT NULL OR agent_sessions.id IS NOT NULL)
    `).all(projectId) as {
      id: number
      branch: string | null
      sessionId: string | null
      kind: AgentSession['agent'] | null
      state: AgentState | null
      model: string | null
      taskStatus: string
      prNumber: number | null
      prCi: TaskPullRequest['ci']
    }[]
    const progress = await readTaskProgress(path, rows.flatMap(({ branch }) => (branch ? [branch] : [])))
    return Object.fromEntries(rows.map(({ id, branch, sessionId, kind, state, model, taskStatus, prNumber, prCi }) => [id, {
      branch,
      ...(branch && progress.has(branch) && { progress: progress.get(branch) }),
      agent: sessionId && kind && state ? { id: sessionId, kind, state, ...(model && { model }) } : null,
      pullRequest: transitions.pullRequest(id, branch, sessionId) ??
        (taskStatus === 'done' && prNumber !== null ? { number: prNumber, state: 'MERGED', ci: prCi } : null),
    }]))
  })
  handle('tasks:list', ({ projectId }) => listOf(projectId))
  handle('tasks:create', ({ projectId, title, body }) => {
    getProject(db, projectId)
    tasks.create(projectId, { title, body })
    return listOf(projectId)
  })
  handle('tasks:update', ({ projectId, id, title, body }) => {
    tasks.update(projectId, id, { title, body })
    return listOf(projectId)
  })
  // Même file pour « Envoyer à un agent » et pour l'étape agent d'une recette : la limite d'agents s'applique.
  function enqueueDispatch(request: DispatchRequest, sender: WebContents): void {
    const { id, projectId, agent } = request
    const { title } = readDispatchTask(db, request, agents.isOpen)
    queue.enqueue({ id, projectId, title, agent }, async (hasSlot) => {
      const started = await dispatch(request, sender, hasSlot)
      if (started) refresh()
      return started
    })
    void queue.drain()
  }
  handle('tasks:dispatch', (request, { sender }) => {
    enqueueDispatch(request, sender)
    return listOf(request.projectId)
  })
  handle('tasks:move', ({ projectId, id, status }) => {
    if (queue.has(id)) throw new Error('Cette tâche est en file d’attente ou en cours d’envoi.')
    tasks.move(projectId, id, status)
    return listOf(projectId)
  })
  handle('tasks:importIssues', async ({ projectId }) => {
    let pending = imports.get(projectId)
    if (!pending) {
      pending = syncIssues(db, projectId).finally(() => { imports.delete(projectId) })
      imports.set(projectId, pending)
    }
    await pending
    return tasks.list(projectId)
  })
  return {
    enqueueDispatch,
    // shortcut: le worker part tout de suite, hors de la file et de sa limite d'agents ; passer par la file si la limite doit s'appliquer.
    async dispatchNow(request: DispatchRequest, sender: WebContents): Promise<void> {
      await dispatch(request, sender, () => true)
      refresh()
    },
    isQueued: queue.has,
    cancelDispatch: queue.cancel,
    dispatchFailure: (projectId: string, id: number) =>
      queue.failures(projectId).find((failure) => failure.id === id)?.message,
    ownsLocalBranch: tasks.ownsLocalBranch,
    refresh,
    close() {
      clearInterval(timer)
      transitions.close()
    },
  }
}

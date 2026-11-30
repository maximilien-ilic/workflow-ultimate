import type { DatabaseSync } from 'node:sqlite'
import type { AgentSessions } from '../agents/sessions'
import { getProject } from '../projects/registry'
import { handle } from '../shell/ipc'
import { syncIssues } from './github-sync'
import { registerTaskQueue } from './queue-ipc'
import { createTaskDispatch, readDispatchTask } from './task-dispatch'
import { createTaskTransitions, TASK_PR_POLL_INTERVAL_MS } from './task-transitions'
import { createTasks } from './tasks'

export function registerTaskHandlers(db: DatabaseSync, agents: Pick<AgentSessions, 'start' | 'activeCount' | 'onSlotAvailable' | 'isOpen'>) {
  const tasks = createTasks(db)
  const imports = new Map<string, Promise<void>>()
  const dispatch = createTaskDispatch(db, agents)
  const queue = registerTaskQueue(agents)
  const transitions = createTaskTransitions(db, queue.notify)
  const refresh = () => void transitions.refresh()
  const timer = setInterval(refresh, TASK_PR_POLL_INTERVAL_MS).unref()
  refresh()
  // Chaque canal vérifie le projet puis renvoie tout son tableau : le renderer n'a qu'un état à remplacer.
  const listOf = (projectId: string) => {
    getProject(db, projectId)
    return tasks.list(projectId)
  }
  const sessionTitles = db.prepare(
    'SELECT agent_session_id AS sessionId, title FROM tasks WHERE agent_session_id IN (SELECT value FROM json_each(?)) ORDER BY id',
  )
  handle('tasks:sessionTitles', ({ sessionIds }) => {
    const rows = sessionTitles.all(JSON.stringify(sessionIds)) as { sessionId: string; title: string }[]
    return Object.fromEntries(rows.map(({ sessionId, title }) => [sessionId, title]))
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
  handle('tasks:dispatch', (request, { sender }) => {
    const { id, projectId, agent } = request
    const { title } = readDispatchTask(db, request, agents.isOpen)
    queue.enqueue({ id, projectId, title, agent }, async (hasSlot) => {
      const started = await dispatch(request, sender, hasSlot)
      if (started) refresh()
      return started
    })
    void queue.drain()
    return listOf(projectId)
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
    ownsLocalBranch: tasks.ownsLocalBranch,
    refresh,
    close() {
      clearInterval(timer)
      transitions.close()
    },
  }
}

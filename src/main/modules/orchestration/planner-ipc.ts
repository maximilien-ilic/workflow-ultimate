import type { DatabaseSync } from 'node:sqlite'
import type { AgentKind } from '../agents/socket'
import { checkedProjectPath, getProject } from '../projects/registry'
import { handle } from '../shell/ipc'
import { planTasks } from './planner'
import { createTasks } from './tasks'

// Le plan n'est qu'une proposition : seul « tasks:addPlanned », envoyé après validation de l'utilisateur, écrit dans le tableau.
export function registerPlannerHandlers(db: DatabaseSync, bins: Record<AgentKind, string>): void {
  const tasks = createTasks(db)
  handle('tasks:plan', async (request) => planTasks(request, await checkedProjectPath(db, request.projectId), bins))
  handle('tasks:addPlanned', ({ projectId, tasks: planned }) => {
    getProject(db, projectId)
    tasks.createPlanned(projectId, planned)
    return tasks.list(projectId)
  })
}

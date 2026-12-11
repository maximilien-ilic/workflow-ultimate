import type { DatabaseSync } from 'node:sqlite'
import type { AgentSessions } from '../agents/sessions'
import { handle } from '../shell/ipc'
import type { Terminals } from '../terminals/ipc'
import type { registerTaskHandlers } from './ipc'
import { showTaskAgent } from './task-dispatch'
import { createWorkers } from './workers'

type Tasks = Pick<ReturnType<typeof registerTaskHandlers>, 'dispatchNow'>

export function registerWorkers(
  db: DatabaseSync,
  agents: Pick<AgentSessions, 'start' | 'resume' | 'isOpen'>,
  terminals: Pick<Terminals, 'onOutput' | 'onExit'> & { kill(id: string): void; forceKill(id: string): void },
  tasks: Tasks,
) {
  const workers = createWorkers(db, {
    dispatch: tasks.dispatchNow,
    start: agents.start,
    resume: agents.resume,
    isOpen: agents.isOpen,
    kill: terminals.kill,
    forceKill: terminals.forceKill,
    announce: showTaskAgent,
  })
  terminals.onOutput(workers.onOutput)
  terminals.onExit(workers.onExit)
  handle('workers:list', ({ projectId }) => workers.list(projectId))
  handle('workers:start', (request, { sender }) => workers.start(request, sender))
  handle('workers:stop', ({ id }) => workers.stop(id))
  handle('workers:retry', ({ id }, { sender }) => workers.retry(id, sender))
  handle('workers:output', ({ attemptId }) => workers.output(attemptId))
  return { onSessionState: workers.onSessionState }
}

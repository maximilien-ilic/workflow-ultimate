import type { DatabaseSync } from 'node:sqlite'
import { handle } from '../shell/ipc'
import { checkedMutationWorktree, checkedWorktree } from './ipc'
import {
  checkpointDiff, createCheckpoint, hasUnsavedChanges, listCheckpoints, restoreCheckpoint,
} from './checkpoints'

// Fin de tour d'un agent (hook Stop / notify) : un point de reprise dans le worktree de sa session.
// Un échec ne doit jamais gêner la suite des événements de l'agent.
export async function checkpointAfterTurn(db: DatabaseSync, sessionId: string): Promise<void> {
  const session = db.prepare('SELECT cwd FROM agent_sessions WHERE id = ?').get(sessionId) as
    | { cwd: string }
    | undefined
  if (!session) return
  try {
    await createCheckpoint(session.cwd, sessionId)
  } catch (error) {
    console.warn('Impossible d’enregistrer le point de reprise de l’agent :', error)
  }
}

// Restaurer sous les pieds d'un agent qui écrit dans le même dossier corromprait son travail.
// Une ligne restée « en cours » dont le terminal est fermé ne bloque pas.
function assertNoAgentWorking(db: DatabaseSync, worktreePath: string, isOpen: (sessionId: string) => boolean): void {
  const rows = db
    .prepare("SELECT id FROM agent_sessions WHERE cwd = ? AND state IN ('starting', 'working', 'waiting')")
    .all(worktreePath) as { id: string }[]
  if (rows.some(({ id }) => isOpen(id))) throw new Error('Un agent est en cours de tour dans ce worktree : attendez la fin de son tour.')
}

export function registerCheckpointHandlers(db: DatabaseSync, isOpen: (sessionId: string) => boolean): void {
  handle('checkpoints:list', async ({ projectId, worktreePath, sessionId }) => {
    const worktree = await checkedWorktree(db, projectId, worktreePath)
    const [points, unsaved] = await Promise.all([
      listCheckpoints(worktree, sessionId), hasUnsavedChanges(worktree, sessionId),
    ])
    return { points: points.map(({ id, createdAt }) => ({ id, createdAt })), unsaved }
  })
  handle('checkpoints:diff', async ({ projectId, worktreePath, sessionId, id }) =>
    checkpointDiff(await checkedWorktree(db, projectId, worktreePath), sessionId, id),
  )
  handle('checkpoints:restore', async ({ projectId, worktreePath, sessionId, id, discardUnsaved }) => {
    const worktree = await checkedMutationWorktree(db, projectId, worktreePath)
    await restoreCheckpoint(worktree, sessionId, id, {
      discardUnsaved, assertIdle: () => assertNoAgentWorking(db, worktree, isOpen),
    })
    return null
  })
}

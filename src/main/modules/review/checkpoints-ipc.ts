import type { DatabaseSync } from 'node:sqlite'
import { handle } from '../shell/ipc'
import { checkedMutationWorktree, checkedWorktree } from './ipc'
import {
  checkpointDiff, createCheckpoint, hasUnsavedChanges, listCheckpoints, prepareCheckpointRestore, restoreCheckpoint,
} from './checkpoints'

function sessionWorktree(db: DatabaseSync, sessionId: string): string | undefined {
  const session = db.prepare('SELECT cwd FROM agent_sessions WHERE id = ?').get(sessionId) as
    | { cwd: string }
    | undefined
  return session?.cwd
}

function assertSessionWorktree(db: DatabaseSync, sessionId: string, worktree: string): void {
  if (sessionWorktree(db, sessionId) !== worktree)
    throw new Error('La session n’appartient pas à ce worktree.')
}

// Fin de tour d'un agent (hook Stop / notify) : un point de reprise dans le worktree de sa session.
// Un échec ne doit jamais gêner la suite des événements de l'agent.
export async function checkpointAfterTurn(db: DatabaseSync, sessionId: string): Promise<string | undefined> {
  const worktree = sessionWorktree(db, sessionId)
  if (!worktree) return
  try {
    if (await createCheckpoint(worktree, sessionId)) return worktree
  } catch (error) {
    console.warn('Impossible d’enregistrer le point de reprise de l’agent :', error)
  }
}

export function registerCheckpointHandlers(
  db: DatabaseSync, hasActiveTurn: (worktree: string) => boolean, afterRestore: () => void,
): void {
  handle('checkpoints:list', async ({ projectId, worktreePath, sessionId }) => {
    const worktree = await checkedWorktree(db, projectId, worktreePath)
    assertSessionWorktree(db, sessionId, worktree)
    const [points, unsaved] = await Promise.all([
      listCheckpoints(worktree, sessionId), hasUnsavedChanges(worktree, sessionId),
    ])
    return { points: points.map(({ id, createdAt }) => ({ id, createdAt })), unsaved }
  })
  handle('checkpoints:diff', async ({ projectId, worktreePath, sessionId, id }) => {
    const worktree = await checkedWorktree(db, projectId, worktreePath)
    assertSessionWorktree(db, sessionId, worktree)
    return checkpointDiff(worktree, sessionId, id)
  })
  handle('checkpoints:prepareRestore', async ({ projectId, worktreePath, sessionId, id }) => {
    const worktree = await checkedWorktree(db, projectId, worktreePath)
    assertSessionWorktree(db, sessionId, worktree)
    return prepareCheckpointRestore(worktree, sessionId, id)
  })
  handle('checkpoints:restore', async ({ projectId, worktreePath, sessionId, id, discardUnsaved, expectedTree }) => {
    const worktree = await checkedMutationWorktree(db, projectId, worktreePath)
    assertSessionWorktree(db, sessionId, worktree)
    try {
      await restoreCheckpoint(worktree, sessionId, id, {
        discardUnsaved,
        expectedTree,
        assertIdle: () => {
          if (hasActiveTurn(worktree)) throw new Error('Un agent est en cours de tour dans ce worktree : attendez la fin de son tour.')
        },
      })
    } finally {
      afterRestore()
    }
    return null
  })
}

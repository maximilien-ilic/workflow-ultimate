// Worktrees en cours de restauration d'un point de reprise : aucun agent ne doit y démarrer un tour
// pendant que des fichiers sont réécrits.
const restoring = new Set<string>()

export const isRestoring = (worktree: string) => restoring.has(worktree)

export function assertNotRestoring(worktree: string): void {
  if (restoring.has(worktree)) throw new Error('Ce worktree est en train d’être restauré : réessayez dans un instant.')
}

export async function whileRestoring<T>(worktree: string, task: () => Promise<T>): Promise<T> {
  restoring.add(worktree)
  try {
    return await task()
  } finally {
    restoring.delete(worktree)
  }
}

// Ce que les agents et les terminaux font dans un worktree, lu avant de le supprimer.
export type WorktreeActivity = {
  hasActiveTurn(worktree: string): boolean
  hasOpenTerminal(worktree: string): boolean
}

const ACTIVE_TURN = 'Un agent travaille dans ce worktree : attendez la fin de son tour avant de le supprimer.'
const OPEN_TERMINAL = 'Un terminal est ouvert dans ce worktree : fermez-le avant de supprimer le worktree.'

export function assertWorktreeIdle(worktree: string, activity: WorktreeActivity): void {
  assertNotRestoring(worktree)
  if (activity.hasActiveTurn(worktree)) throw new Error(ACTIVE_TURN)
  if (activity.hasOpenTerminal(worktree)) throw new Error(OPEN_TERMINAL)
}

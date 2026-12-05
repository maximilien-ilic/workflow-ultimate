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

import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'

// Worktrees en cours de restauration d'un point de reprise : aucun agent ne doit y démarrer un tour
// pendant que des fichiers sont réécrits.
const restoring = new Set<string>()

// Chemin réel : un lien symbolique ou un chemin non normalisé désigne le même worktree.
// Un chemin qui n'existe plus est seulement normalisé.
export function canonicalPath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

// Appelé à chaque frappe d'un terminal : sans restauration en cours, aucun accès au système de fichiers.
export const isRestoring = (worktree: string) => restoring.size > 0 && restoring.has(canonicalPath(worktree))

const BUSY = 'Ce worktree est occupé par une autre opération (restauration ou nettoyage) : réessayez dans un instant.'

export function assertNotRestoring(worktree: string): void {
  if (isRestoring(worktree)) throw new Error('Ce worktree est en train d’être restauré : réessayez dans un instant.')
}

export async function whileRestoring<T>(worktree: string, task: () => Promise<T>): Promise<T> {
  const key = canonicalPath(worktree)
  // Réservation exclusive : un second appelant est refusé, et n'efface jamais celle d'un autre.
  if (restoring.has(key)) throw new Error(BUSY)
  restoring.add(key)
  try {
    return await task()
  } finally {
    restoring.delete(key)
  }
}

// Ce que les agents et les terminaux font dans un worktree, lu avant de le supprimer.
export type WorktreeActivity = {
  hasActiveTurn(worktree: string): boolean
  hasOpenTerminal(worktree: string): boolean
}

const ACTIVE_TURN = 'Un agent travaille dans ce worktree : attendez la fin de son tour avant de le supprimer.'
const OPEN_TERMINAL = 'Un terminal est ouvert dans ce worktree : fermez-le avant de supprimer le worktree.'

// Sans le contrôle de restauration : pour un appelant qui a déjà réservé le worktree (`whileRestoring`).
export function assertNoActivity(worktree: string, activity: WorktreeActivity): void {
  if (activity.hasActiveTurn(worktree)) throw new Error(ACTIVE_TURN)
  if (activity.hasOpenTerminal(worktree)) throw new Error(OPEN_TERMINAL)
}

export function assertWorktreeIdle(worktree: string, activity: WorktreeActivity): void {
  assertNotRestoring(worktree)
  assertNoActivity(worktree, activity)
}

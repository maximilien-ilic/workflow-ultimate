import { listWorktrees } from '../projects/worktrees'
import { readProgressLine } from '../projects/task-folder'

// Première ligne de progress.md par branche de tâche. Une lecture impossible n'affiche simplement rien.
export async function readTaskProgress(repo: string, branches: string[]): Promise<Map<string, string>> {
  const worktrees = await listWorktrees(repo).catch(() => [])
  const lines = await Promise.all(branches.map(async (branch) => {
    const worktree = worktrees.find((candidate) => candidate.branch === branch)
    const line = worktree && !worktree.main ? await readProgressLine(worktree.path, branch).catch(() => null) : null
    return [branch, line] as const
  }))
  return new Map(lines.flatMap(([branch, line]) => (line ? [[branch, line] as const] : [])))
}

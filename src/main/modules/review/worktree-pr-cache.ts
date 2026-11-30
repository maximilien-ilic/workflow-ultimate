import type { WorktreePrState } from '../../../shared/ipc'
import { WORKTREE_PR_READ_CONCURRENCY } from '../../../shared/worktree-pr'

const refreshInterval = 60_000
const maxConcurrent = WORKTREE_PR_READ_CONCURRENCY
type Entry = { expires: number; result: Promise<WorktreePrState> }
type WorktreeHead = { branch: string | null; head: string | null }

export function createWorktreePrCache(
  read: (path: string, branch: string, head: string) => Promise<WorktreePrState>,
  now = () => performance.now(),
) {
  const entries = new Map<string, Entry>()
  let active = 0

  return async (path: string, snapshot: () => Promise<WorktreeHead>): Promise<WorktreePrState> => {
    const { branch, head } = await snapshot()
    if (!branch) return 'none'
    if (!head) return 'unknown'

    const start = now()
    for (const [key, entry] of entries) {
      if (entry.expires <= start) entries.delete(key)
    }

    const key = JSON.stringify([path, branch, head])
    const cached = entries.get(key)
    if (cached) return cached.result
    if (active >= maxConcurrent) return 'unknown'

    active++
    const entry: Entry = {
      expires: Infinity,
      result: Promise.resolve()
        .then(() => read(path, branch, head))
        .then(async (state): Promise<WorktreePrState> => {
          const current = await snapshot()
          if (current.branch === branch && current.head === head) return state
          entries.delete(key)
          return 'unknown'
        })
        .catch((): WorktreePrState => 'unknown')
        .finally(() => {
          entry.expires = now() + refreshInterval
          active--
        }),
    }
    entries.set(key, entry)
    return entry.result
  }
}

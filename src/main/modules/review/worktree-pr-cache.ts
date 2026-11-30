import type { WorktreePrState } from '../../../shared/ipc'

const refreshInterval = 60_000
const maxConcurrent = 2
type Entry = { branch: string; expires: number; result: Promise<WorktreePrState>; pending: boolean }

export function createWorktreePrCache(
  read: (path: string, branch: string) => Promise<WorktreePrState>,
  now = () => performance.now(),
) {
  const entries = new Map<string, Entry>()
  let active = 0

  return async (path: string, branch: string): Promise<WorktreePrState> => {
    const start = now()
    for (const [key, entry] of entries) {
      if (!entry.pending && entry.expires <= start) entries.delete(key)
    }

    const cached = entries.get(path)
    if (cached) return cached.branch === branch ? cached.result : 'unknown'
    if (active >= maxConcurrent) return 'unknown'

    active++
    const entry: Entry = {
      branch,
      expires: Infinity,
      pending: true,
      result: Promise.resolve()
        .then(() => read(path, branch))
        .catch((): WorktreePrState => 'unknown')
        .finally(() => {
          entry.pending = false
          entry.expires = now() + refreshInterval
          active--
        }),
    }
    entries.set(path, entry)
    return entry.result
  }
}

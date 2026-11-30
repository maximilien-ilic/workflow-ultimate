import type { IpcRequest, WorktreePrState } from '../../../shared/ipc'
import { WORKTREE_PR_READ_CONCURRENCY } from '../../../shared/worktree-pr'

type Request = IpcRequest<'review:worktreePrState'>
type Target = Request & { key: string }

export function createCityPrReader(read: (request: Request) => Promise<WorktreePrState>) {
  let previous = Promise.resolve()

  return (
    targets: readonly Target[],
    isCurrent: () => boolean,
    publish: (key: string, state: WorktreePrState) => void,
  ) => {
    async function cycle() {
      const pending = targets.values()
      async function readNext() {
        for (const { key, ...request } of pending) {
          if (!isCurrent()) return
          const state = await read(request).catch((): WorktreePrState => 'unknown')
          if (isCurrent()) publish(key, state)
        }
      }
      const concurrency = Math.min(WORKTREE_PR_READ_CONCURRENCY, targets.length)
      await Promise.all(Array.from({ length: concurrency }, readNext))
    }

    previous = previous.then(cycle, cycle)
    return previous
  }
}

export function retainCityPrStates(
  states: ReadonlyMap<string, WorktreePrState>,
  keys: readonly string[],
): Map<string, WorktreePrState> {
  const retained = new Map<string, WorktreePrState>()
  for (const key of keys) {
    const state = states.get(key)
    if (state !== undefined) retained.set(key, state)
  }
  return retained
}

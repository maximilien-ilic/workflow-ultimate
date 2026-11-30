import { expect, it, vi } from 'vitest'
import type { WorktreePrState } from '../../../shared/ipc'
import { createWorktreePrCache } from './worktree-pr-cache'

it('partage une lecture et son résultat pendant soixante secondes par worktree', async () => {
  let clock = 0
  const read = vi.fn(async (): Promise<WorktreePrState> => 'open')
  const state = createWorktreePrCache(read, () => clock)
  const requests = [state('/repo', 'first'), state('/repo', 'first')]
  await expect(Promise.all(requests)).resolves.toEqual(['open', 'open'])
  clock = 59_999
  await expect(state('/repo', 'first')).resolves.toBe('open')
  await expect(state('/repo', 'replacement')).resolves.toBe('unknown')
  expect(read).toHaveBeenCalledTimes(1)
  clock = 60_000
  await expect(state('/repo', 'replacement')).resolves.toBe('open')
  expect(read).toHaveBeenCalledTimes(2)
})

it('borne les lectures concurrentes et absorbe une erreur de gh', async () => {
  const failures: ((reason: Error) => void)[] = []
  const read = vi.fn(
    () =>
      new Promise<WorktreePrState>((_, reject) => {
        failures.push(reject)
      }),
  )
  const state = createWorktreePrCache(read, () => 0)
  const first = state('/one', 'work')
  const second = state('/two', 'work')
  await expect(state('/three', 'work')).resolves.toBe('unknown')
  expect(read).toHaveBeenCalledTimes(2)
  for (const fail of failures) fail(new Error('Hors ligne'))
  await expect(first).resolves.toBe('unknown')
  await expect(second).resolves.toBe('unknown')
  await expect(state('/two', 'work')).resolves.toBe('unknown')
  expect(read).toHaveBeenCalledTimes(2)
})

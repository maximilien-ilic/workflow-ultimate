import { expect, it, vi } from 'vitest'
import type { WorktreePrState } from '../../../shared/ipc'
import { createWorktreePrCache } from './worktree-pr-cache'

it('partage une lecture et son résultat pendant soixante secondes par worktree', async () => {
  let clock = 0
  const read = vi.fn(async (): Promise<WorktreePrState> => 'open')
  const state = createWorktreePrCache(read, () => clock)
  const first = async () => ({ branch: 'first', head: 'initial' })
  const next = async () => ({ branch: 'first', head: 'next' })
  const requests = [state('/repo', first), state('/repo', first)]
  await expect(Promise.all(requests)).resolves.toEqual(['open', 'open'])
  clock = 59_999
  await expect(state('/repo', first)).resolves.toBe('open')
  expect(read).toHaveBeenCalledTimes(1)
  await expect(state('/repo', next)).resolves.toBe('open')
  expect(read).toHaveBeenCalledTimes(2)
  clock = 60_000
  await expect(state('/repo', first)).resolves.toBe('open')
  expect(read).toHaveBeenCalledTimes(3)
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
  const snapshot = async () => ({ branch: 'work', head: 'commit' })
  const first = state('/one', snapshot)
  const second = state('/two', snapshot)
  await expect(state('/three', snapshot)).resolves.toBe('unknown')
  expect(read).toHaveBeenCalledTimes(2)
  for (const fail of failures) fail(new Error('Hors ligne'))
  await expect(first).resolves.toBe('unknown')
  await expect(second).resolves.toBe('unknown')
  await expect(state('/two', snapshot)).resolves.toBe('unknown')
  expect(read).toHaveBeenCalledTimes(2)
})

it.each([
  { branch: 'work', head: 'next' },
  { branch: 'replacement', head: 'initial' },
])('écarte une réponse en vol après passage à $branch@$head', async (replacement) => {
  let tip = { branch: 'work', head: 'initial' }
  const snapshot = async () => tip
  let complete: (state: WorktreePrState) => void = () => {}
  const read = vi.fn<() => Promise<WorktreePrState>>()
    .mockImplementationOnce(() => new Promise((resolve) => { complete = resolve }))
    .mockResolvedValue('open')
  const state = createWorktreePrCache(read, () => 0)
  const first = state('/repo', snapshot)
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1))

  tip = replacement
  const next = state('/repo', snapshot)
  complete('merged')

  await expect(first).resolves.toBe('unknown')
  await expect(next).resolves.toBe('open')
  expect(read).toHaveBeenLastCalledWith('/repo', replacement.branch, replacement.head)
})

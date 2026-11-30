import { expect, it, vi } from 'vitest'
import type { WorktreePrState } from '../../../shared/ipc'
import { createCityPrReader } from './city-pr-reader'

const target = (key: string) => ({ key, projectId: key, worktreePath: '/' + key })

function deferredState() {
  let complete!: (state: WorktreePrState) => void
  const result = new Promise<WorktreePrState>((resolve) => { complete = resolve })
  return { result, complete }
}

it('publie les réponses rapides en gardant au plus deux lectures en vol', async () => {
  const slow = deferredState()
  const other = deferredState()
  const read = vi.fn()
    .mockResolvedValueOnce('open')
    .mockReturnValueOnce(slow.result)
    .mockReturnValueOnce(other.result)
    .mockResolvedValueOnce('none')
  const refresh = createCityPrReader(read)
  const publish = vi.fn()
  const cycle = refresh(['rapide', 'lent', 'autre', 'dernier'].map(target), () => true, publish)

  try {
    await vi.waitFor(() => expect(publish).toHaveBeenCalledExactlyOnceWith('rapide', 'open'))
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3))
  } finally {
    slow.complete('closed')
    other.complete('merged')
    await cycle
  }
  expect(publish).toHaveBeenCalledWith('lent', 'closed')
  expect(publish).toHaveBeenCalledWith('autre', 'merged')
  expect(publish).toHaveBeenCalledWith('dernier', 'none')
})

it('attend la fin du cycle précédent et ignore les inventaires devenus obsolètes', async () => {
  const slow = deferredState()
  const read = vi.fn().mockReturnValueOnce(slow.result).mockResolvedValue('open')
  const refresh = createCityPrReader(read)
  const publishOld = vi.fn()
  const publishNew = vi.fn()
  let current = true
  const previous = refresh([target('ancienne-branche')], () => current, publishOld)
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1))
  current = false

  const discarded = refresh([target('autre-branche')], () => false, publishOld)
  const next = refresh([target('nouvelle-branche')], () => true, publishNew)
  try {
    await Promise.resolve()
    expect(read).toHaveBeenCalledTimes(1)
  } finally {
    slow.complete('merged')
    await Promise.all([previous, discarded, next])
  }
  expect(read).toHaveBeenCalledTimes(2)
  expect(publishOld).not.toHaveBeenCalled()
  expect(publishNew).toHaveBeenCalledExactlyOnceWith('nouvelle-branche', 'open')
})

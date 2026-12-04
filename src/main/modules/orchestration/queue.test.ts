import { expect, it, vi } from 'vitest'
import { createTaskQueue } from './queue'

const job = (id: number) => ({ id, projectId: 'project', title: `Tâche ${id}`, agent: 'codex' as const })

it('remplit trois places puis repart dans l’ordre choisi quand une place se libère', async () => {
  const launched: number[] = []
  let active = 0
  const queue = createTaskQueue(() => active < 3, vi.fn())
  for (const id of [1, 2, 3, 4, 5]) {
    queue.enqueue(job(id), async () => {
      launched.push(id)
      active++
      return true
    })
  }
  await queue.drain()
  expect(launched).toEqual([1, 2, 3])
  expect(queue.list().map(({ id }) => id)).toEqual([4, 5])
  queue.move(5, -1)
  expect(queue.list().map(({ id }) => id)).toEqual([5, 4])
  active--
  await queue.drain()
  expect(launched).toEqual([1, 2, 3, 5])
  expect(queue.list()).toEqual([job(4)])
})

it('refuse les doublons, remet un départ différé en tête et continue après un échec', async () => {
  const changed = vi.fn()
  const queue = createTaskQueue(() => true, changed)
  const first = vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('PTY absent'))
  const next = vi.fn().mockResolvedValue(true)
  queue.enqueue(job(1), first)
  queue.enqueue(job(2), next)
  expect(() => queue.enqueue(job(1), next)).toThrow(/déjà/)
  await queue.drain()
  expect(queue.list()).toEqual([job(1), job(2)])
  expect(next).not.toHaveBeenCalled()
  await queue.drain()
  expect(queue.list()).toEqual([])
  expect(changed).toHaveBeenCalledWith('project', 'Tâche 1 : PTY absent')
  expect(next).toHaveBeenCalledOnce()
})

it('garde les erreurs de chaque projet et efface seulement celles des tâches réessayées avec succès', async () => {
  const queue = createTaskQueue(() => true, vi.fn())
  queue.enqueue(job(1), async () => { throw new Error('PTY absent') })
  queue.enqueue({ ...job(2), projectId: 'autre' }, async () => { throw new Error('Dossier absent') })
  await queue.drain()
  expect(queue.list()).toEqual([])
  expect(queue.failures('project')).toEqual([{ id: 1, message: 'Tâche 1 : PTY absent' }])
  expect(queue.failures('autre')).toEqual([{ id: 2, message: 'Tâche 2 : Dossier absent' }])

  queue.enqueue(job(3), async () => true)
  await queue.drain()
  expect(queue.failures('project')).toEqual([{ id: 1, message: 'Tâche 1 : PTY absent' }])
  queue.enqueue(job(1), async () => true)
  await queue.drain()
  expect(queue.failures('project')).toEqual([])
  expect(queue.failures('autre')).toEqual([{ id: 2, message: 'Tâche 2 : Dossier absent' }])
})

it('relance la file si une place se libère pendant la fin du cycle précédent', async () => {
  let active = 0
  const queue = createTaskQueue(() => active === 0, vi.fn())
  let markDeferred!: () => void
  const deferred = new Promise<void>((resolve) => { markDeferred = resolve })
  let allowRetry!: () => void
  const canRetry = new Promise<void>((resolve) => { allowRetry = resolve })
  const launch = vi.fn().mockResolvedValue(true)
  launch.mockImplementationOnce(async (hasSlot: () => boolean) => {
    active++
    const canStart = hasSlot()
    markDeferred()
    await canRetry
    return canStart
  })
  queue.enqueue(job(1), launch)

  const first = queue.drain()
  await deferred
  active--
  // La place se libère avant que le cycle précédent ait remis la tâche en tête.
  const available = queue.drain()
  allowRetry()
  await Promise.all([first, available])

  expect(launch).toHaveBeenCalledTimes(2)
  expect(queue.list()).toEqual([])
})

it('annule un envoi qui attend une place : il ne part pas quand la place se libère', async () => {
  let active = 3
  const launch = vi.fn().mockResolvedValue(true)
  const queue = createTaskQueue(() => active < 3, vi.fn())
  queue.enqueue(job(1), launch)
  await queue.drain()
  expect(queue.cancel(1)).toBe(true)
  expect(queue.cancel(1)).toBe(false)
  active = 0
  await queue.drain()
  expect(launch).not.toHaveBeenCalled()
  expect(queue.has(1)).toBe(false)
})

it('annuler pendant la préparation : l’envoi perd sa place, n’est pas remis en file et ne repart pas', async () => {
  const active = 0
  let prepared!: () => void
  const queue = createTaskQueue(() => active < 1, vi.fn())
  const preparation = new Promise<void>((resolve) => { prepared = resolve })
  const launch = vi.fn(async (hasSlot: () => boolean) => {
    await preparation
    return hasSlot()
  })
  queue.enqueue(job(1), launch)
  const draining = queue.drain()
  await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce())
  expect(queue.cancel(1)).toBe(true)
  prepared()
  await draining
  expect(queue.list()).toEqual([])
  expect(queue.has(1)).toBe(false)
  await queue.drain()
  expect(launch).toHaveBeenCalledOnce()
})

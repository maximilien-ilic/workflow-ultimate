import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

// Faux processus utilitaire : `kill` n'empêche pas la livraison des messages déjà en route.
class FakeChild extends EventEmitter {
  postMessage = vi.fn()
  kill = vi.fn(() => true)
}
const children: FakeChild[] = []
vi.mock('electron', () => ({
  utilityProcess: {
    fork: () => {
      const child = new FakeChild()
      children.push(child)
      return child
    },
  },
}))
const { shouldRestart, startPtyHost } = await import('./pty-host')

describe('startPtyHost', () => {
  it('ne relaie plus les messages du pty-host après stop (#536)', () => {
    const host = startPtyHost('pty-host.js')
    const received = vi.fn()
    host.events.on('event', received)
    host.stop()
    children.at(-1)!.emit('message', { type: 'exit', id: 'terminal', exitCode: 0, signal: null })
    expect(received).not.toHaveBeenCalled()
  })
})

describe('shouldRestart', () => {
  it('redémarre tant qu’il y a moins de 5 arrêts dans la dernière minute', () => {
    expect(shouldRestart([], 100_000)).toBe(true)
    expect(
      shouldRestart(
        [1, 2, 3, 4].map((s) => 100_000 - s * 1000),
        100_000,
      ),
    ).toBe(true)
  })
  it('abandonne au-delà de 5 arrêts en une minute', () => {
    expect(
      shouldRestart(
        [1, 2, 3, 4, 5].map((s) => 100_000 - s * 1000),
        100_000,
      ),
    ).toBe(false)
  })
  it('oublie les arrêts de plus d’une minute', () => {
    expect(
      shouldRestart(
        [1, 2, 3, 4, 5].map((s) => 100_000 - 61_000 - s),
        100_000,
      ),
    ).toBe(true)
  })
})

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IDLE_QUIET_MS, lastLines, waitForTerminal, type TerminalActivity } from './inspect'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('rend les dernières lignes sans séquences de contrôle ni texte réécrit', () => {
  const output = 'un\r\n\x1b[31mdeux\x1b[0m\r\n10 %\r100 %\r\ntrois\r\n\r\n'
  expect(lastLines(output, 3)).toEqual(['deux', '100 %', 'trois'])
  expect(lastLines('', 3)).toEqual([])
})

it('attend la fin du processus et rend son code', async () => {
  const activity: TerminalActivity = { lastOutputAt: Date.now() }
  const waited = waitForTerminal(activity, 'exit', 60_000)
  await vi.advanceTimersByTimeAsync(IDLE_QUIET_MS * 2)
  activity.exitCode = 3
  await vi.advanceTimersByTimeAsync(1_000)
  await expect(waited).resolves.toEqual({ reason: 'exit', exitCode: 3 })
})

it('rend le signal d’une fin interrompue', async () => {
  const waited = waitForTerminal({ lastOutputAt: Date.now(), exitCode: 0, signal: 9 }, 'exit', 1_000)
  await expect(waited).resolves.toEqual({ reason: 'exit', exitCode: 0, signal: 9 })
})

it('attend que la sortie se taise', async () => {
  const activity: TerminalActivity = { lastOutputAt: Date.now() }
  const done = vi.fn()
  void waitForTerminal(activity, 'idle', 60_000).then(done)
  await vi.advanceTimersByTimeAsync(IDLE_QUIET_MS - 500)
  activity.lastOutputAt = Date.now()
  await vi.advanceTimersByTimeAsync(IDLE_QUIET_MS - 500)
  expect(done).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(done).toHaveBeenCalledWith({ reason: 'idle' })
})

it('abandonne au délai maximal', async () => {
  const waited = waitForTerminal({ lastOutputAt: Date.now() }, 'exit', 1_000)
  await vi.advanceTimersByTimeAsync(1_000)
  await expect(waited).resolves.toEqual({ reason: 'timeout' })
})

it('ne laisse aucun timer quand l’attente est abandonnée', async () => {
  const abort = new AbortController()
  const done = vi.fn()
  waitForTerminal({ lastOutputAt: Date.now() }, 'exit', 60_000, abort.signal).catch(done)
  await vi.advanceTimersByTimeAsync(500)
  abort.abort()
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(0)
  expect(done).toHaveBeenCalled()
})

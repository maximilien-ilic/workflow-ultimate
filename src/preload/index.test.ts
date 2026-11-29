import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { WuApi } from './index'

const invoke = vi.fn<(channel: string, request: unknown) => Promise<unknown>>().mockResolvedValue(undefined)

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: Object.assign(new EventEmitter(), { invoke }),
  webUtils: {},
}))

const { contextBridge, ipcRenderer } = await import('electron')
await import('./index')
const api: WuApi = vi.mocked(contextBridge.exposeInMainWorld).mock.lastCall?.[1]

it('désabonne seulement l’écouteur demandé des événements de notifications', () => {
  const first = vi.fn()
  const second = vi.fn()
  const unsubscribe = api.onAgentDesktopEvent(first)
  const unsubscribeSecond = api.onAgentDesktopEvent(second)
  const sound = { type: 'play-sound' }
  const show = { type: 'show-terminal', terminalId: 'terminal' }
  ipcRenderer.emit('agents:desktop', {}, sound)
  unsubscribe()
  ipcRenderer.emit('agents:desktop', {}, show)
  expect(first).toHaveBeenCalledExactlyOnceWith(sound)
  expect(second.mock.calls).toEqual([[sound], [show]])
  unsubscribeSecond()
})

it('transmet les canaux définis dans le contrat IPC', async () => {
  await api.invoke('app:info', {})
  expect(invoke).toHaveBeenCalledWith('app:info', {})
})

it('refuse les canaux absents du contrat avant de les transmettre', async () => {
  invoke.mockClear()
  // Le renderer appelle le pont en JavaScript. Le type TypeScript ne filtre pas cet appel.
  const callFromRenderer = api.invoke as (channel: string, request: unknown) => Promise<unknown>
  await expect(callFromRenderer('example:unregistered', {})).rejects.toThrow(/canal IPC/i)
  expect(invoke).not.toHaveBeenCalled()
})

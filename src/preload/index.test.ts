import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { WuApi } from './index'

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: new EventEmitter(),
  webUtils: {},
}))

const { contextBridge, ipcRenderer } = await import('electron')

it('désabonne seulement l’écouteur demandé des événements de notifications', async () => {
  await import('./index')
  const api: WuApi = vi.mocked(contextBridge.exposeInMainWorld).mock.lastCall?.[1]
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

import { expect, it, vi } from 'vitest'

type Navigation = { url: string; isMainFrame: boolean; preventDefault: () => void }
const on = vi.fn<(event: string, listener: (navigation: Navigation) => void) => void>()

vi.mock('electron', () => ({
  app: { isPackaged: false },
  BrowserWindow: class {
    webContents = {
      on,
      setWindowOpenHandler: vi.fn(),
      session: { setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn() },
    }
    loadURL = vi.fn(async () => {})
  },
}))
const { createRendererWindow, rendererUrl } = await import('./window')

it.each(['will-frame-navigate', 'will-redirect'])('bloque les frames secondaires (%s)', (name) => {
  on.mockClear()
  createRendererWindow({})
  const listener = on.mock.calls.find(([event]) => event === name)?.[1]
  expect(listener).toBeTypeOf('function')

  const preventDefault = vi.fn()
  listener!({ url: rendererUrl(), isMainFrame: false, preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()

  preventDefault.mockClear()
  listener!({ url: rendererUrl(), isMainFrame: true, preventDefault })
  expect(preventDefault).not.toHaveBeenCalled()
})

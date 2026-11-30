import { describe, expect, it, vi } from 'vitest'

const setPermissionCheckHandler = vi.fn<Electron.Session['setPermissionCheckHandler']>()
const setPermissionRequestHandler = vi.fn<Electron.Session['setPermissionRequestHandler']>()

vi.mock('electron', () => ({
  app: { isPackaged: false },
  BrowserWindow: class {
    webContents = {
      on: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      session: { setPermissionCheckHandler, setPermissionRequestHandler },
    }
    loadURL = vi.fn(async () => {})
  },
}))
const { createRendererWindow, devRendererUrl, rendererUrl } = await import('./window')

describe('devRendererUrl', () => {
  it.each([
    ['http://localhost:5173/', 'http://localhost:5173/'],
    ['http://127.0.0.1:5173/', 'http://127.0.0.1:5173/'],
    ['http://[::1]:5173/', 'http://[::1]:5173/'],
  ])('accepte un serveur Vite local : %s', (url, expected) => {
    expect(devRendererUrl({ ELECTRON_RENDERER_URL: url }, false)).toBe(expected)
  })

  it.each([
    ['https://evil.example/'],
    ['http://localhost.evil.example/'],
    ['file:///tmp/evil.html'],
    ['pas une url'],
  ])('refuse une URL qui ne vient pas d’un serveur local : %s', (url) => {
    expect(devRendererUrl({ ELECTRON_RENDERER_URL: url }, false)).toBeUndefined()
  })

  it('ignore la variable dans un build packagé', () => {
    expect(devRendererUrl({ ELECTRON_RENDERER_URL: 'http://localhost:5173/' }, true)).toBeUndefined()
  })
})

describe('permissions du renderer', () => {
  it('refuse les permissions par défaut, avec une exception pour le presse-papiers du frame principal', () => {
    const contents = createRendererWindow({}).webContents
    const check = setPermissionCheckHandler.mock.lastCall?.[0]
    const request = setPermissionRequestHandler.mock.lastCall?.[0]
    expect(check).toBeTypeOf('function')
    expect(request).toBeTypeOf('function')

    const frame = { isMainFrame: true, requestingUrl: rendererUrl() + '#quick-launch' }
    expect(check!(contents, 'clipboard-read', 'null', frame)).toBe(true)
    expect(check!(contents, 'media', 'null', frame)).toBe(false)
    expect(check!(contents, 'clipboard-read', 'null', { ...frame, isMainFrame: false })).toBe(false)
    expect(check!(null, 'clipboard-read', 'null', { isMainFrame: false })).toBe(false)

    const reply = vi.fn()
    request!(contents, 'clipboard-sanitized-write', reply, frame)
    expect(reply).toHaveBeenLastCalledWith(true)
    request!(contents, 'clipboard-sanitized-write', reply, { ...frame, requestingUrl: 'https://example.test/' })
    expect(reply).toHaveBeenLastCalledWith(false)
    request!(contents, 'notifications', reply, frame)
    expect(reply).toHaveBeenLastCalledWith(false)
  })
})

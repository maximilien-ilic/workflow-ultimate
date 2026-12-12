import { beforeEach, describe, expect, it, vi } from 'vitest'

type Listener = (...args: never[]) => unknown
type FakeContents = ReturnType<typeof fakeContents>
const projectId = '123e4567-e89b-42d3-a456-426614174000'
const otherProject = '223e4567-e89b-42d3-a456-426614174000'
const tabId = '323e4567-e89b-42d3-a456-426614174000'
const handlers = new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>()
const views: { options: Electron.WebContentsViewConstructorOptions; webContents: FakeContents; visible: boolean; bounds?: unknown }[] = []
const sessions = new Map<string, ReturnType<typeof fakeSession>>()

function fakeContents() {
  const listeners = new Map<string, Listener>()
  return {
    listeners,
    on: vi.fn((name: string, listener: Listener) => listeners.set(name, listener)),
    setWindowOpenHandler: vi.fn(),
    loadURL: vi.fn(async () => {}),
    getURL: () => 'http://localhost:3000/',
    getTitle: () => 'Dev',
    navigationHistory: { canGoBack: () => false, canGoForward: () => false, goBack: vi.fn(), goForward: vi.fn() },
    reload: vi.fn(),
    close: vi.fn(),
    debugger: { isAttached: vi.fn(() => false), detach: vi.fn() },
  }
}

function fakeSession() {
  const listeners = new Map<string, Listener>()
  return {
    listeners,
    clearStorageData: vi.fn(async () => {}),
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    on: vi.fn((name: string, listener: Listener) => listeners.set(name, listener)),
  }
}

vi.mock('electron', () => ({
  app: { isPackaged: true },
  ipcMain: { handle: (channel: string, handler: never) => handlers.set(channel, handler) },
  session: {
    fromPartition: (partition: string) => {
      if (!sessions.has(partition)) sessions.set(partition, fakeSession())
      return sessions.get(partition)
    },
  },
  WebContentsView: class {
    webContents = fakeContents()
    visible = true
    bounds: unknown
    constructor(public options: Electron.WebContentsViewConstructorOptions) {
      views.push(this)
    }
    setVisible(visible: boolean) { this.visible = visible }
    setBounds(bounds: unknown) { this.bounds = bounds }
  },
}))

const { registerBrowser } = await import('./views')
const { rendererUrl } = await import('../shell/window')

const send = vi.fn()
const windowListeners = new Map<string, Listener>()
const window = {
  isDestroyed: () => false,
  contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
  webContents: { send, focus: vi.fn(), on: (name: string, listener: Listener) => windowListeners.set(name, listener) },
}
const event = { sender: window.webContents, senderFrame: { url: rendererUrl(), parent: null } }
const tabs = registerBrowser(window as never)
const invoke = (channel: string, request: unknown) => handlers.get(channel)!(event, request)
const open = (url: string, id = tabId, project = projectId) => invoke('browser:open', { tabId: id, projectId: project, url })

beforeEach(async () => {
  await invoke('browser:close', { tabId, projectId })
  views.length = 0
  send.mockClear()
})

describe('vues du navigateur intégré', () => {
  it('crée une vue sandboxée, sans Node, dans la session du projet', async () => {
    await open('http://localhost:3000/')
    const [view] = views
    expect(view!.options.webPreferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: `persist:browser-${projectId}`,
    })
    expect(view!.options.webPreferences?.preload).toBeUndefined()
    expect(view!.webContents.loadURL).toHaveBeenCalledWith('http://localhost:3000/')
    expect(window.contentView.addChildView).toHaveBeenCalledWith(view)
  })

  it('sépare les sessions par projet et refuse permissions et téléchargements', async () => {
    await open('http://localhost:3000/', '423e4567-e89b-42d3-a456-426614174000', otherProject)
    const session = sessions.get(`persist:browser-${otherProject}`)!
    expect(views[0]!.options.webPreferences?.partition).toBe(`persist:browser-${otherProject}`)
    const reply = vi.fn()
    const requestHandler = session.setPermissionRequestHandler.mock.calls[0]![0] as Listener
    requestHandler({} as never, 'media' as never, reply as never)
    expect(reply).toHaveBeenCalledWith(false)
    const checkHandler = session.setPermissionCheckHandler.mock.calls[0]![0] as Listener
    expect(checkHandler()).toBe(false)
    const download = { preventDefault: vi.fn() }
    session.listeners.get('will-download')!(download as never)
    expect(download.preventDefault).toHaveBeenCalled()
  })

  it('refuse les popups', async () => {
    await open('http://localhost:3000/')
    const handler = views[0]!.webContents.setWindowOpenHandler.mock.calls[0]![0] as Listener
    expect(handler({ url: 'http://localhost:3000/popup' } as never)).toEqual({ action: 'deny' })
  })

  it.each(['will-frame-navigate', 'will-redirect'])('bloque une origine non ouverte (%s) et le signale', async (name) => {
    await open('https://example.com/')
    const guard = views[0]!.webContents.listeners.get(name)!
    const allowed = { url: 'https://example.com/next', preventDefault: vi.fn() }
    guard(allowed as never)
    expect(allowed.preventDefault).not.toHaveBeenCalled()
    const local = { url: 'http://127.0.0.1:8000/', preventDefault: vi.fn() }
    guard(local as never)
    expect(local.preventDefault).not.toHaveBeenCalled()
    const blocked = { url: 'https://tracker.test/', preventDefault: vi.fn() }
    guard(blocked as never)
    expect(blocked.preventDefault).toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith('browser:event', { type: 'blocked', tabId, url: 'https://tracker.test/' })
  })

  it('affiche seulement l’onglet demandé, aux bornes demandées', async () => {
    await open('http://localhost:3000/')
    const bounds = { x: 10, y: 20, width: 300, height: 200 }
    await invoke('browser:layout', { tab: { tabId, projectId }, bounds })
    expect(views[0]).toMatchObject({ visible: true, bounds })
    await invoke('browser:layout', { tab: null, bounds })
    expect(views[0]!.visible).toBe(false)
  })

  it('remonte l’adresse et le titre de la page', async () => {
    await open('http://localhost:3000/')
    views[0]!.webContents.listeners.get('did-navigate')!()
    expect(send).toHaveBeenCalledWith('browser:event', {
      type: 'page', tabId, url: 'http://localhost:3000/', title: 'Dev', canGoBack: false, canGoForward: false,
    })
  })

  it('signale seulement les échecs de navigation principale qui ne sont pas des annulations', async () => {
    await open('http://localhost:3000/')
    const failure = views[0]!.webContents.listeners.get('did-fail-load')!
    const url = 'http://localhost:3001/'
    failure({} as never, -102 as never, 'ERR_CONNECTION_REFUSED' as never, url as never, false as never)
    failure({} as never, -3 as never, 'ERR_ABORTED' as never, url as never, true as never)
    expect(send).not.toHaveBeenCalled()
    failure({} as never, -102 as never, 'ERR_CONNECTION_REFUSED' as never, url as never, true as never)
    expect(send).toHaveBeenLastCalledWith('browser:event', {
      type: 'failed', tabId, url, code: 'ERR_CONNECTION_REFUSED', canGoBack: false, canGoForward: false,
    })
    send.mockClear()
    const { listeners } = views[0]!.webContents
    listeners.get('page-title-updated')!()
    expect(send).not.toHaveBeenCalled()
    listeners.get('did-navigate')!()
    expect(send).toHaveBeenLastCalledWith('browser:event', expect.objectContaining({ type: 'page', tabId }))
  })

  it('ferme la vue de l’onglet', async () => {
    await open('http://localhost:3000/')
    await invoke('browser:close', { tabId, projectId })
    expect(window.contentView.removeChildView).toHaveBeenCalledWith(views[0])
    expect(views[0]!.webContents.close).toHaveBeenCalled()
  })

  it('refuse sans effet un onglet inconnu ou d’un autre projet', async () => {
    await open('http://localhost:3000/')
    const [view] = views
    const contents = view!.webContents
    const bounds = { x: 1, y: 2, width: 3, height: 4 }
    const unknown = '523e4567-e89b-42d3-a456-426614174000'
    await open('https://evil.test/', tabId, otherProject)
    for (const target of [{ tabId, projectId: otherProject }, { tabId: unknown, projectId }]) {
      await invoke('browser:command', { ...target, command: 'reload' })
      await invoke('browser:layout', { tab: target, bounds })
      await invoke('browser:close', target)
    }
    expect(views).toHaveLength(1)
    expect(contents.loadURL).toHaveBeenCalledTimes(1)
    expect(contents.reload).not.toHaveBeenCalled()
    expect(view).toMatchObject({ visible: false })
    expect(contents.close).not.toHaveBeenCalled()
    await invoke('browser:command', { tabId, projectId, command: 'reload' })
    expect(contents.reload).toHaveBeenCalledOnce()
  })

  it('relaie à l’appli la palette et Échap tapés dans la page web', async () => {
    await invoke('browser:shortcuts', { bindings: ['Ctrl+Shift+P'] })
    await open('http://localhost:3000/')
    const relay = views[0]!.webContents.listeners.get('before-input-event')!
    const key = (input: Partial<Electron.Input>) => {
      const event = { preventDefault: vi.fn() }
      relay(event as never, { type: 'keyDown', key: 'a', code: 'KeyA', control: false, alt: false, shift: false, meta: false, ...input } as never)
      return event.preventDefault
    }
    expect(key({ key: 'P', code: 'KeyP', control: true, shift: true })).toHaveBeenCalled()
    expect(send).toHaveBeenLastCalledWith('browser:event', {
      type: 'key', tabId, key: 'P', code: 'KeyP', control: true, alt: false, shift: true, meta: false,
    })
    expect(window.webContents.focus).toHaveBeenCalled()
    expect(key({ key: 'Escape', code: 'Escape' })).not.toHaveBeenCalled()
    expect(send).toHaveBeenLastCalledWith('browser:event', expect.objectContaining({ type: 'key', key: 'Escape' }))
    send.mockClear()
    expect(key({ key: 'c', code: 'KeyC', control: true })).not.toHaveBeenCalled()
    expect(key({ key: 'P', code: 'KeyP', control: true, shift: true, type: 'keyUp' })).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('liste aux agents les onglets de leur projet seulement', async () => {
    await open('http://localhost:3000/')
    expect(tabs.list(projectId)).toEqual([{ tabId, url: 'http://localhost:3000/', title: 'Dev' }])
    expect(tabs.list(otherProject)).not.toContainEqual(expect.objectContaining({ tabId }))
    expect(tabs.tab({ tabId, projectId })?.tabId).toBe(tabId)
    expect(tabs.tab({ tabId, projectId: otherProject })).toBeUndefined()
  })

  it('crée un onglet d’agent et l’annonce au renderer dans le worktree de l’agent', async () => {
    const tab = tabs.create(projectId, '/repo', 'http://localhost:3000/')
    expect(send).toHaveBeenCalledWith('browser:event', {
      type: 'opened', tabId: tab.tabId, projectId, cwd: '/repo', url: 'http://localhost:3000/',
    })
    expect(views[0]).toMatchObject({ visible: false, bounds: { x: 0, y: 0, width: 1280, height: 800 } })
    expect(tabs.tab({ tabId: tab.tabId, projectId })).toBe(tab)
    await invoke('browser:close', { tabId: tab.tabId, projectId })
  })

  it('détache le débogueur d’un agent à la fermeture de l’onglet', async () => {
    await open('http://localhost:3000/')
    const contents = views[0]!.webContents
    contents.debugger.isAttached.mockReturnValue(true)
    await invoke('browser:close', { tabId, projectId })
    expect(contents.debugger.detach).toHaveBeenCalled()
  })

  it('ferme toutes les vues quand le renderer principal se recharge', async () => {
    await open('http://localhost:3000/')
    windowListeners.get('did-navigate')!()
    expect(views[0]!.webContents.close).toHaveBeenCalled()
  })
})

it('efface uniquement le stockage du projet retiré', async () => {
  await open('http://localhost:3000/')
  await open('http://localhost:3000/', '623e4567-e89b-42d3-a456-426614174000', otherProject)
  await tabs.closeProject?.(projectId)
  expect(sessions.get(`persist:browser-${projectId}`)!.clearStorageData).toHaveBeenCalledOnce()
  expect(sessions.get(`persist:browser-${otherProject}`)!.clearStorageData).not.toHaveBeenCalled()
})

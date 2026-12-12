import { randomUUID } from 'node:crypto'
import { session as sessions, WebContentsView, type BrowserWindow } from 'electron'
import type { BrowserEvent } from '../../../shared/ipc'
import { handle } from '../shell/ipc'
import { isNavigationAllowed, relaysToApp } from './policy'

export type Tab = { tabId: string; view: WebContentsView; projectId: string; openedOrigins: Set<string> }
type TabRef = { tabId: string; projectId: string }
// Accès des agents (CLI) : toujours par le projet de l'agent.
export type BrowserTabs = {
  list(projectId: string): { tabId: string; url: string; title: string }[]
  tab(ref: TabRef): Tab | undefined
  create(projectId: string, cwd: string, url: string): Tab
  closeProject?(projectId: string): Promise<void>
  onClose?(listener: (tabId: string) => void): void
}

// Un onglet ouvert par un agent reste caché tant que l'utilisateur ne l'affiche pas : il lui faut une taille
// pour la mise en page, les clics et les captures.
const HIDDEN_VIEWPORT = { x: 0, y: 0, width: 1280, height: 800 }

const ERR_ABORTED = -3

const lockedPartitions = new Set<string>()

// Une session persistante par projet : cookies et stockage ne passent pas d'un projet à l'autre.
export const browserPartition = (projectId: string) => `persist:browser-${projectId}`

// Aucune permission (caméra, notifications, presse-papiers…) ni téléchargement depuis une page web.
function lockSession(partition: string): void {
  if (lockedPartitions.has(partition)) return
  lockedPartitions.add(partition)
  const session = sessions.fromPartition(partition)
  session.setPermissionRequestHandler((_contents, _permission, reply) => reply(false))
  session.setPermissionCheckHandler(() => false)
  session.on('will-download', (event) => event.preventDefault())
}

export function registerBrowser(window: BrowserWindow): BrowserTabs {
  const tabs = new Map<string, Tab>()
  let shortcuts = new Set<string>()
  const closeListeners: ((tabId: string) => void)[] = []
  const send = (event: BrowserEvent) => {
    if (!window.isDestroyed()) window.webContents.send('browser:event', event)
  }

  function createTab(tabId: string, projectId: string): Tab {
    const partition = browserPartition(projectId)
    lockSession(partition)
    const view = new WebContentsView({
      webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    const tab = { tabId, view, projectId, openedOrigins: new Set<string>() }
    const contents = view.webContents
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    const guard = (event: Electron.Event<{ url: string }>) => {
      if (isNavigationAllowed(event.url, tab.openedOrigins)) return
      event.preventDefault()
      send({ type: 'blocked', tabId, url: event.url })
    }
    contents.on('will-frame-navigate', guard)
    contents.on('will-redirect', guard)
    const history = () => ({
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
    })
    let failed = false
    const report = () => {
      if (failed) return
      send({ type: 'page', tabId, url: contents.getURL(), title: contents.getTitle(), ...history() })
    }
    const committed = () => {
      failed = false
      report()
    }
    // Une page web qui a le focus garde le clavier : les raccourcis de l'appli sont rejoués dans le renderer.
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !relaysToApp(input, shortcuts)) return
      if (input.key !== 'Escape') event.preventDefault()
      window.webContents.focus()
      const { key, code, control, alt, shift, meta } = input
      send({ type: 'key', tabId, key, code, control, alt, shift, meta })
    })
    contents.on('did-navigate', committed)
    contents.on('did-navigate-in-page', (_event, _url, isMainFrame) => {
      if (isMainFrame) committed()
    })
    contents.on('did-fail-load', (_event, errorCode, code, url, isMainFrame) => {
      // Chromium annule les navigations remplacées avec ERR_ABORTED.
      if (!isMainFrame || errorCode === ERR_ABORTED) return
      failed = true
      send({ type: 'failed', tabId, url, code, ...history() })
    })
    contents.on('page-title-updated', report)
    view.setVisible(false)
    view.setBounds(HIDDEN_VIEWPORT)
    window.contentView.addChildView(view)
    tabs.set(tabId, tab)
    return tab
  }

  // Un onglet n'est accessible qu'avec le projet qui l'a ouvert.
  const owned = ({ tabId, projectId }: TabRef) => {
    const tab = tabs.get(tabId)
    return tab?.projectId === projectId ? tab : undefined
  }

  function close(tabId: string): void {
    const tab = tabs.get(tabId)
    if (!tab) return
    tabs.delete(tabId)
    window.contentView.removeChildView(tab.view)
    if (tab.view.webContents.debugger.isAttached()) tab.view.webContents.debugger.detach()
    tab.view.webContents.close()
    for (const listener of closeListeners) listener(tabId)
  }

  async function closeProject(projectId: string): Promise<void> {
    for (const tab of tabs.values()) if (tab.projectId === projectId) close(tab.tabId)
    await sessions.fromPartition(browserPartition(projectId)).clearStorageData()
  }

  handle('browser:open', ({ tabId, projectId, url }) => {
    const tab = tabs.has(tabId) ? owned({ tabId, projectId }) : createTab(tabId, projectId)
    if (!tab) return null
    tab.openedOrigins.add(new URL(url).origin)
    // Les échecs de navigation sont signalés par did-fail-load.
    tab.view.webContents.loadURL(url).catch(() => {})
    return null
  })

  handle('browser:command', ({ command, ...ref }) => {
    const contents = owned(ref)?.view.webContents
    if (command === 'back') contents?.navigationHistory.goBack()
    if (command === 'forward') contents?.navigationHistory.goForward()
    if (command === 'reload') contents?.reload()
    return null
  })

  // Le renderer place la vue sur sa zone d'affichage ; les autres onglets restent cachés.
  handle('browser:layout', ({ tab, bounds }) => {
    if (tab && !owned(tab)) return null
    for (const [id, { view }] of tabs) {
      view.setVisible(id === tab?.tabId)
      if (id === tab?.tabId) view.setBounds(bounds)
    }
    return null
  })

  handle('browser:close', (ref) => {
    if (owned(ref)) close(ref.tabId)
    return null
  })

  handle('browser:shortcuts', ({ bindings }, event) => {
    if (event.sender === window.webContents) shortcuts = new Set(bindings)
    return null
  })

  // Un renderer rechargé a perdu ses onglets : leurs vues ne doivent pas rester par-dessus.
  window.webContents.on('did-navigate', () => {
    shortcuts.clear()
    for (const id of tabs.keys()) close(id)
  })

  return {
    list: (projectId) => [...tabs.values()]
      .filter((tab) => tab.projectId === projectId)
      .map(({ tabId, view }) => ({ tabId, url: view.webContents.getURL(), title: view.webContents.getTitle() })),
    tab: owned,
    create(projectId, cwd, url) {
      const tab = createTab(randomUUID(), projectId)
      send({ type: 'opened', tabId: tab.tabId, projectId, cwd, url })
      return tab
    },
    closeProject,
    onClose: (listener) => void closeListeners.push(listener),
  }
}

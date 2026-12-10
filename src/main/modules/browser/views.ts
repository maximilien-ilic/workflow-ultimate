import { session as sessions, WebContentsView, type BrowserWindow } from 'electron'
import type { BrowserEvent } from '../../../shared/ipc'
import { handle } from '../shell/ipc'
import { isNavigationAllowed } from './policy'

type Tab = { view: WebContentsView; openedOrigins: Set<string> }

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

export function registerBrowser(window: BrowserWindow): void {
  const tabs = new Map<string, Tab>()
  const send = (event: BrowserEvent) => {
    if (!window.isDestroyed()) window.webContents.send('browser:event', event)
  }

  function createTab(tabId: string, projectId: string): Tab {
    const partition = browserPartition(projectId)
    lockSession(partition)
    const view = new WebContentsView({
      webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    const tab = { view, openedOrigins: new Set<string>() }
    const contents = view.webContents
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    const guard = (event: Electron.Event<{ url: string }>) => {
      if (isNavigationAllowed(event.url, tab.openedOrigins)) return
      event.preventDefault()
      send({ type: 'blocked', tabId, url: event.url })
    }
    contents.on('will-frame-navigate', guard)
    contents.on('will-redirect', guard)
    const report = () => send({
      type: 'page',
      tabId,
      url: contents.getURL(),
      title: contents.getTitle(),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
    })
    contents.on('did-navigate', report)
    contents.on('did-navigate-in-page', report)
    contents.on('page-title-updated', report)
    view.setVisible(false)
    window.contentView.addChildView(view)
    tabs.set(tabId, tab)
    return tab
  }

  function close(tabId: string): void {
    const tab = tabs.get(tabId)
    if (!tab) return
    tabs.delete(tabId)
    window.contentView.removeChildView(tab.view)
    tab.view.webContents.close()
  }

  handle('browser:open', ({ tabId, projectId, url }) => {
    const tab = tabs.get(tabId) ?? createTab(tabId, projectId)
    tab.openedOrigins.add(new URL(url).origin)
    // shortcut: un échec de chargement laisse la page vide, afficher l'erreur si le cas gêne.
    tab.view.webContents.loadURL(url).catch(() => {})
    return null
  })

  handle('browser:command', ({ tabId, command }) => {
    const contents = tabs.get(tabId)?.view.webContents
    if (command === 'back') contents?.navigationHistory.goBack()
    if (command === 'forward') contents?.navigationHistory.goForward()
    if (command === 'reload') contents?.reload()
    return null
  })

  // Le renderer place la vue sur sa zone d'affichage ; les autres onglets restent cachés.
  handle('browser:layout', ({ tabId, bounds }) => {
    for (const [id, { view }] of tabs) {
      view.setVisible(id === tabId)
      if (id === tabId) view.setBounds(bounds)
    }
    return null
  })

  handle('browser:close', ({ tabId }) => {
    close(tabId)
    return null
  })

  // Un renderer rechargé a perdu ses onglets : leurs vues ne doivent pas rester par-dessus.
  window.webContents.on('did-navigate', () => [...tabs.keys()].forEach(close))
}

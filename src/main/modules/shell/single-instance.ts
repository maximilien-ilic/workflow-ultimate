import { app, BrowserWindow } from 'electron'
import { isQuickLaunchWindow, showQuickLaunch } from './quick-launch'

const actionId = /^[a-z0-9.-]+$/
export const quickLaunchActionId = 'agents.quick-launch'

export function parseAction(argv: readonly string[]): string | null {
  for (let index = 1; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '--') break
    if (arg === '--action' || arg?.startsWith('--action=')) {
      const value = arg === '--action' ? argv[index + 1] : arg.slice('--action='.length)
      if (arg === '--action' && value?.startsWith('-')) return null
      return value && actionId.test(value) ? value : null
    }
  }
  return null
}

function mainWindow(): BrowserWindow | undefined {
  return BrowserWindow.getAllWindows().find((window) => !isQuickLaunchWindow(window))
}

export function showMainWindow(window = mainWindow()): void {
  if (!window) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

function toggleMainWindow(): void {
  const window = mainWindow()
  if (!window) return
  if (window.isVisible() && !window.isMinimized()) window.hide()
  else showMainWindow()
}

const actions = new Map<string, () => void>([
  ['window.show', showMainWindow],
  ['window.toggle', toggleMainWindow],
  [
    quickLaunchActionId,
    () => {
      const main = mainWindow()
      if (main) showQuickLaunch(main)
    },
  ],
])

export function runMainAction(id: string): boolean {
  const action = actions.get(id)
  if (!action) {
    console.warn(`Action inconnue : ${id}`)
    return false
  }
  action()
  return true
}

export function registerSingleInstance(): boolean {
  // Chromium peut réordonner les arguments transmis par second-instance.
  if (!app.requestSingleInstanceLock({ action: parseAction(process.argv) })) return false

  let pendingActions: string[] | undefined = []
  app.once('browser-window-created', () => {
    // La première fenêtre est la principale. Laisser son constructeur et le reste de l'initialisation se terminer.
    queueMicrotask(() => {
      const actions = pendingActions ?? []
      pendingActions = undefined
      for (const action of actions) runMainAction(action)
    })
  })
  app.on('second-instance', (_event, _argv, _cwd, data) => {
    const id = data && typeof data === 'object' && 'action' in data ? data.action : null
    const action = typeof id === 'string' && actionId.test(id) ? id : 'window.show'
    if (pendingActions) pendingActions.push(action)
    else runMainAction(action)
  })
  return true
}

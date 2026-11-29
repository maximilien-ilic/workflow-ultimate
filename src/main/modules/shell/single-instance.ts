import { app, BrowserWindow } from 'electron'
import type { ShellAgentAction } from '../../../shared/ipc'
import { isQuickLaunchWindow, showQuickLaunch } from './quick-launch'

const actionId = /^[a-z0-9.-]+$/
export const quickLaunchActionId = 'agents.quick-launch'
const agentActions: readonly ShellAgentAction[] = ['agents.next-waiting', 'agents.overview']
let pendingActions: (() => void)[] | undefined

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

function showAgentAction(action: ShellAgentAction): void {
  const window = mainWindow()
  if (!window) return
  showMainWindow(window)
  const contents = window.webContents
  const send = () => {
    if (!contents.isDestroyed()) contents.send('shell:agent-action', action)
  }
  if (contents.isLoadingMainFrame()) contents.once('did-finish-load', send)
  else send()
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
  ...agentActions.map((action): [string, () => void] => [action, () => showAgentAction(action)]),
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

export function runStartupAction(): void {
  const queued = pendingActions
  pendingActions = undefined
  for (const action of queued ?? []) action()
}

function showStartupWindow(id: string | null): void {
  // Afficher le parent d'abord pour que le lanceur prenne le focus en dernier.
  if (!id || id === quickLaunchActionId) mainWindow()?.show()
  if (id && !runMainAction(id)) mainWindow()?.show()
}

export function registerSingleInstance(): boolean {
  const startupAction = parseAction(process.argv)
  // Chromium peut réordonner les arguments transmis par second-instance.
  if (!app.requestSingleInstanceLock({ action: startupAction })) return false

  // L'action initiale précède celles reçues avant que la fenêtre soit prête.
  pendingActions = [() => showStartupWindow(startupAction)]
  app.on('second-instance', (_event, _argv, _cwd, data) => {
    const id = data && typeof data === 'object' && 'action' in data ? data.action : null
    const action = typeof id === 'string' && actionId.test(id) ? id : 'window.show'
    if (pendingActions) pendingActions.push(() => runMainAction(action))
    else runMainAction(action)
  })
  return true
}

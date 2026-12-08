import { app, Menu, Notification, Tray, nativeImage, type BrowserWindow } from 'electron'
import { basename } from 'node:path'
import { agentPortraitFile } from '../../../shared/agent-species'
import { agentLabel } from '../../../shared/agent-label'
import type { AgentDesktopEvent, AgentSession } from '../../../shared/ipc'
import appIconPath from '../../../../build/icons/512x512.png?asset'
import trayIconPath from '../../../../build/icons/32x32.png?asset'
import waitingIconPath from './tray-waiting.png?asset'
import { notificationSound, setNotificationSound } from './settings'
import type { Reminder } from './reminders'
import { showMainWindow } from './single-instance'

const portraits = import.meta.glob<string>('../../../renderer/modules/agents/portraits/*.png', {
  eager: true,
  import: 'default',
  query: '?asset',
})

const appTitle = 'Workflow Ultimate'
const notificationLabels = {
  waiting: { symbol: '◐', text: 'attend une réponse' },
  done: { symbol: '✓', text: 'a terminé' },
  error: { symbol: '✕', text: 'est en erreur' },
}
const notificationActions = ['Ouvrir', 'Répondre plus tard']
const OPEN_ACTION = 0
const MAX_RETAINED_NOTIFICATIONS = 64
const notifications = new Set<Notification>()

function openAgent(window: BrowserWindow, terminalId: string): void {
  if (window.isDestroyed()) return
  showMainWindow(window)
  const contents = window.webContents
  const selectTerminal = () =>
    contents.send('agents:desktop', { type: 'show-terminal', terminalId } satisfies AgentDesktopEvent)
  if (contents.isLoadingMainFrame()) contents.once('did-finish-load', selectTerminal)
  else selectTerminal()
}

type Presented = { title: string; body: string; icon: string; onClick: () => void }

function present(window: BrowserWindow, { title, body, icon, onClick }: Presented): void {
  if (!Notification.isSupported()) return
  const notification = new Notification({
    title,
    body: body.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    icon,
    silent: true,
    // Boutons affichés seulement si le serveur de notifications annonce « actions » (Plasma) ; sinon le clic suffit.
    actions: notificationActions.map((text) => ({ type: 'button', text })),
  })
  // Garder l'objet Electron accessible tant que le bureau peut encore signaler un clic.
  notifications.add(notification)
  // Libnotify peut omettre « close » ; on garde la main sur les clics les plus récents.
  if (notifications.size > MAX_RETAINED_NOTIFICATIONS) {
    const oldest = notifications.values().next().value!
    notifications.delete(oldest)
    oldest.close()
  }
  const release = () => notifications.delete(notification)
  notification.once('close', release)
  notification.once('failed', release)
  notification.once('click', () => {
    release()
    onClick()
  })
  notification.on('action', ({ actionIndex }) => {
    if (actionIndex === OPEN_ACTION) {
      release()
      onClick()
    } else notification.close()
  })
  // Libnotify ne transmet pas l'option de son d'Electron. On joue le son depuis l'appli.
  if (soundEnabled()) {
    notification.once('show', () => {
      if (!window.isDestroyed())
        window.webContents.send('agents:desktop', { type: 'play-sound' } satisfies AgentDesktopEvent)
    })
  }
  notification.show()
}

const sessionIcon = (session: AgentSession) =>
  portraits[`../../../renderer/modules/agents/portraits/${agentPortraitFile(session.id, session.agent)}`] ?? appIconPath

function notify(window: BrowserWindow, session: AgentSession, title: string, project: string): void {
  const { terminalId } = session
  if (!terminalId) return
  present(window, { title, body: project, icon: sessionIcon(session), onClick: () => openAgent(window, terminalId) })
}

// Rappel rare (voir reminders.ts) : l'agent attendu s'ouvre au clic, les quêtes ramènent la fenêtre.
export function presentReminder(window: BrowserWindow, reminder: Reminder): void {
  if (reminder.kind === 'stalled') {
    const { quests, minutes } = reminder
    present(window, {
      title: 'Rappel : rien n’avance',
      body: `${quests} ${quests > 1 ? 'quêtes' : 'quête'} en cours, sans avancée depuis ${minutes} min.`,
      icon: appIconPath,
      onClick: () => showMainWindow(window),
    })
    return
  }
  const { session, minutes } = reminder
  const { terminalId } = session
  present(window, {
    title: `${notificationLabels.waiting.symbol} ${agentLabel[session.agent]} attend une réponse`,
    body: `${basename(session.cwd)} · en attente depuis ${minutes} min`,
    icon: sessionIcon(session),
    onClick: () => (terminalId ? openAgent(window, terminalId) : showMainWindow(window)),
  })
}

let sound = false
function soundEnabled(): boolean {
  try {
    sound = notificationSound()
  } catch (error) {
    console.warn('Impossible de lire le réglage sonore des notifications :', error)
  }
  return sound
}

export function registerAgentDesktop(
  window: BrowserWindow,
  publishNtfy: (session: AgentSession, state: 'waiting' | 'error') => Promise<void>,
  projectName: (cwd: string) => Promise<string>,
): (session: AgentSession) => void {
  const appIcon = nativeImage.createFromPath(trayIconPath)
  const waitingIcon = nativeImage.createFromPath(waitingIconPath)
  const tray = new Tray(appIcon)
  tray.setToolTip(appTitle)
  tray.on('click', () => showMainWindow(window))
  function updateMenu(): void {
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Afficher Workflow Ultimate', click: () => showMainWindow(window) },
      {
        label: 'Son des notifications',
        type: 'checkbox',
        checked: soundEnabled(),
        click: ({ checked }) => {
          try {
            setNotificationSound(checked)
            sound = checked
          } catch (error) {
            console.warn('Impossible d’enregistrer le réglage sonore des notifications :', error)
          }
          updateMenu()
        },
      },
    ]))
  }

  updateMenu()
  app.once('will-quit', () => tray.destroy())
  const waitingSessions = new Set<string>()

  return (session) => {
    const { id, state, agent } = session
    const wasWaiting = waitingSessions.size > 0
    if (state === 'waiting') waitingSessions.add(id)
    else waitingSessions.delete(id)
    const hasWaiting = waitingSessions.size > 0
    if (wasWaiting !== hasWaiting) tray.setImage(hasWaiting ? waitingIcon : appIcon)
    if (window.isDestroyed() || window.isFocused()) return
    if (state === 'waiting' || state === 'error') void publishNtfy(session, state)
    if (state !== 'waiting' && state !== 'done' && state !== 'error') return
    const { symbol, text } = notificationLabels[state]
    // Le corps nomme le projet, comme l'alerte ntfy, et non le dossier du worktree.
    void projectName(session.cwd).catch(() => basename(session.cwd)).then((project) =>
      notify(window, session, `${symbol} ${agentLabel[agent]} ${text}`, project))
  }
}

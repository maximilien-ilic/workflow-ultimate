import { app, Menu, Notification, Tray, nativeImage, type BrowserWindow } from 'electron'
import { basename } from 'node:path'
import { agentPortraitFile } from '../../../shared/agent-species'
import { agentLabel } from '../../../shared/agent-label'
import type { AgentDesktopEvent, AgentSession, DecisionGate } from '../../../shared/ipc'
import appIconPath from '../../../../build/icons/512x512.png?asset'
import trayIconPath from '../../../../build/icons/32x32.png?asset'
import waitingIconPath from './tray-waiting.png?asset'
import { handle } from './ipc'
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

export type ProjectIdentity = { id: string; name: string; path: string }
const projectFromPath = (path: string): ProjectIdentity => ({ id: path, name: basename(path), path })

function openAgent(window: BrowserWindow, terminalId: string, fallbackIds: string[] = []): void {
  if (window.isDestroyed()) return
  showMainWindow(window)
  const contents = window.webContents
  const selectTerminal = () =>
    contents.send('agents:desktop', {
      type: 'show-terminal', terminalId, ...(fallbackIds.length > 0 && { fallbackIds }),
    } satisfies AgentDesktopEvent)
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

// Groupe par dépôt Git et ajoute le plus court suffixe de chemin pour distinguer les homonymes.
function visiblePathParts(path: string): string[] {
  const parts = path.replaceAll('\\', '/').split('/').filter(Boolean)
  return parts[0] === 'home' ? parts.slice(2) : parts
}

function distinguishingSuffix(project: ProjectIdentity, peers: ProjectIdentity[]): string {
  const parts = visiblePathParts(project.path)
  for (let length = 1; length <= parts.length; length++) {
    const suffix = parts.slice(-length).join('/')
    if (peers.every((peer) => visiblePathParts(peer.path).slice(-length).join('/') !== suffix)) return suffix
  }
  return parts.slice(-2).join('/') || project.name
}

function projectSummary(projects: ProjectIdentity[]): string {
  const grouped = new Map<string, { project: ProjectIdentity; count: number }>()
  for (const project of projects) {
    const entry = grouped.get(project.id)
    if (entry) entry.count++
    else grouped.set(project.id, { project, count: 1 })
  }
  const nameCounts = new Map<string, number>()
  for (const { project } of grouped.values()) nameCounts.set(project.name, (nameCounts.get(project.name) ?? 0) + 1)
  return [...grouped.values()]
    .map(({ project, count }) => {
      const peers = [...grouped.values()]
        .map(({ project: other }) => other)
        .filter((other) => other.id !== project.id && other.name === project.name)
      const suffix = (nameCounts.get(project.name) ?? 0) > 1 ? ` (${distinguishingSuffix(project, peers)})` : ''
      const label = `${project.name}${suffix}`
      return count > 1 ? `${label} (${count})` : label
    })
    .join(', ')
}

const sessionIcon = (session: AgentSession) =>
  portraits[`../../../renderer/modules/agents/portraits/${agentPortraitFile(session.id, session.agent)}`] ?? appIconPath

function notify(window: BrowserWindow, session: AgentSession, title: string, project: string, fallbackIds: string[] = []): void {
  const { terminalId } = session
  if (!terminalId) return
  present(window, { title, body: project, icon: sessionIcon(session), onClick: () => openAgent(window, terminalId, fallbackIds) })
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

// Question d'un run pour l'humain : le clic ramène la fenêtre, dont le tableau de tâches permet de répondre.
export function presentRunQuestion(window: BrowserWindow, runTitle: string, text: string): void {
  present(window, {
    title: `Run « ${runTitle} » : une question vous attend`,
    body: text,
    icon: appIconPath,
    onClick: () => showMainWindow(window),
  })
}

// Porte de décision : la tâche reste bloquée jusqu'au choix, dans l'Accueil ou le tableau de tâches.
export function presentDecisionGate(window: BrowserWindow, { taskTitle, question }: DecisionGate): void {
  present(window, {
    title: `Tâche « ${taskTitle} » : une décision vous attend`,
    body: question,
    icon: appIconPath,
    onClick: () => showMainWindow(window),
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
  projectIdentity: (cwd: string) => Promise<ProjectIdentity> = async (cwd) => projectFromPath(cwd),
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

  // Mode Focus : les fins des autres quêtes sont retenues puis livrées en une fois à la sortie.
  let focusQuest: string | null = null
  const held = new Map<string, { session: AgentSession; project: ProjectIdentity }>()
  // La livraison à la fermeture reste synchrone et utilise l’identité déjà résolue.
  function deliverHeld(): void {
    const entries = [...held.values()]
    held.clear()
    const [first] = entries
    if (!first || window.isDestroyed()) return
    const { symbol, text } = notificationLabels.done
    if (entries.length === 1) return notify(window, first.session, `${symbol} ${agentLabel[first.session.agent]} ${text}`, first.project.name)
    // Les entrées retenues ont toutes un terminal : le clic ouvre le premier encore présent du groupe.
    const fallbackIds = entries.slice(1).map(({ session }) => session.terminalId!)
    notify(window, first.session, `${symbol} ${entries.length} agents ont terminé`, projectSummary(entries.map(({ project }) => project)), fallbackIds)
  }
  handle('shell:focusQuest', ({ terminalId }) => {
    focusQuest = terminalId
    if (!terminalId) deliverHeld()
    return null
  })
  // Fermer la fenêtre quitte l'appli : les fins retenues sont livrées avant, tant que la fenêtre existe.
  window.on('close', deliverHeld)
  // Un rechargement du renderer fait perdre le mode Focus.
  window.webContents.on('did-start-loading', () => {
    focusQuest = null
    deliverHeld()
  })

  return (session) => {
    const { id, state, agent } = session
    if (state !== 'done') held.delete(id)
    const wasWaiting = waitingSessions.size > 0
    if (state === 'waiting') waitingSessions.add(id)
    else waitingSessions.delete(id)
    const hasWaiting = waitingSessions.size > 0
    if (wasWaiting !== hasWaiting) tray.setImage(hasWaiting ? waitingIcon : appIcon)
    if (window.isDestroyed() || window.isFocused()) return
    if (state === 'waiting' || state === 'error') void publishNtfy(session, state)
    if (state !== 'waiting' && state !== 'done' && state !== 'error') return
    if (state === 'done' && focusQuest && session.terminalId && session.terminalId !== focusQuest) {
      const entry = { session, project: projectFromPath(session.cwd) }
      held.set(id, entry)
      // L’identité résolue remplace le repli du dossier si la session est toujours retenue.
      void projectIdentity(session.cwd).then(
        (project) => { if (held.get(id) === entry) entry.project = project },
        () => {},
      )
      return
    }
    const { symbol, text } = notificationLabels[state]
    // Le corps nomme le projet, comme l'alerte ntfy, et non le dossier du worktree.
    void projectName(session.cwd).catch(() => basename(session.cwd)).then((project) => {
      // La fenêtre a pu prendre le focus ou être détruite pendant la résolution du nom.
      if (window.isDestroyed() || window.isFocused()) return
      notify(window, session, `${symbol} ${agentLabel[agent]} ${text}`, project)
    })
  }
}

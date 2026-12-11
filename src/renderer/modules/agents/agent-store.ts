import { otherAgentCliIds, type AgentActivity, type AgentEvent, type AgentSession, type AgentState, type QuickAgentStarted } from '../../../shared/ipc'
import { QUICK_LAUNCH_HASH } from '../../../shared/quick-launch-route'
import { agentLabel } from '../../../shared/agent-label'
import type { LaunchChoice } from '../../../shared/model-routing'
import { terminalStore } from '../terminals/terminal-store'
import notificationSoundUrl from '../shell/notification.wav'
import { resumedTitle } from './resumed-title'

window.wu.onAgentDesktopEvent((event) => {
  if (event.type === 'show-terminal') terminalStore.showFirstPane([event.terminalId, ...(event.fallbackIds ?? [])])
  else void new Audio(notificationSoundUrl).play().catch(() => {})
})

export type AgentInfo = {
  sessionId: string
  agent: AgentSession['agent']
  title: string
  startedAt: number
  state: AgentState
  exited: boolean // le processus de l'agent est terminé : seul « Reprendre » a encore un sens
}

const KEY = 'wu.agents'
const mainWindow = window.location.hash !== QUICK_LAUNCH_HASH
const agents = new Map<string, AgentInfo>(load())
const listeners = new Set<() => void>()
let version = 0

const activityListeners = new Set<() => void>()
let activities = new Map<string, AgentActivity>()

export const agentActivities = {
  get: (): ReadonlyMap<string, AgentActivity> => activities,
  subscribe(listener: () => void) {
    activityListeners.add(listener)
    return () => activityListeners.delete(listener)
  },
}

function setActivity(terminalId: string, activity: AgentActivity | null) {
  if ((activities.get(terminalId) ?? null) === activity) return
  activities = new Map(activities)
  if (activity) activities.set(terminalId, activity)
  else activities.delete(terminalId)
  activityListeners.forEach((listener) => listener())
}

function load(): [string, AgentInfo][] {
  try {
    const saved = sessionStorage.getItem(KEY) ?? (mainWindow ? localStorage.getItem(KEY) : null)
    return JSON.parse(saved ?? '[]') as [string, AgentInfo][]
  } catch {
    return []
  }
}

function changed() {
  version++
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...agents]))
  } catch {
    // sans stockage, l'en-tête d'agent disparaît seulement après un rechargement
  }
  listeners.forEach((l) => l())
}

// Le profil garde le lien entre le volet et la session après un arrêt complet.
if (mainWindow) {
  let savedTabs = terminalStore.get().tabs
  terminalStore.subscribe(() => {
    const { tabs } = terminalStore.get()
    if (tabs === savedTabs) return
    savedTabs = tabs
    const attached = [...agents].filter(([terminalId]) => terminalStore.hasPane(terminalId))
    try {
      localStorage.setItem(KEY, JSON.stringify(attached))
    } catch {
      // L'en-tête reste disponible après un rechargement via sessionStorage.
    }
  })
}

// Le PTY peut émettre des événements pendant la restauration, avant la création de l’onglet.
const EARLY_EVENT_LIMIT = 100
const earlyStates = new Map<string, AgentEvent>()
window.wu.onAgentEvent((event) => {
  const { terminalId, sessionId, state } = event
  const info = agents.get(terminalId)
  if (info && info.sessionId !== sessionId) return
  if (event.type === 'activity') {
    if (!info?.exited) setActivity(terminalId, event.activity)
    return
  }
  if (state !== 'working') setActivity(terminalId, null)
  if (!info) {
    earlyStates.delete(terminalId)
    earlyStates.set(terminalId, event)
    if (earlyStates.size > EARLY_EVENT_LIMIT) earlyStates.delete(earlyStates.keys().next().value!)
    return
  }
  agents.set(terminalId, { ...info, state })
  changed()
})
// Fins de processus arrivées avant que l'agent soit connu (avant la réponse de agents:start) : appliquées
// au moment de started(). Bornées : seuls les tout derniers terminaux comptent.
const earlyExits = new Set<string>()

window.wu.onTerminalEvent((event) => {
  // pty-host perdu : tous les processus d'agents ont disparu, « Reprendre » doit être proposé partout.
  if (event.type === 'host-restarted') {
    if (activities.size) {
      activities = new Map()
      activityListeners.forEach((listener) => listener())
    }
    for (const [terminalId, info] of agents) agents.set(terminalId, { ...info, exited: true })
    changed()
    return
  }
  if (event.type !== 'exit') return
  setActivity(event.id, null)
  const info = agents.get(event.id)
  if (!info) {
    earlyExits.add(event.id)
    if (earlyExits.size > EARLY_EVENT_LIMIT) earlyExits.delete(earlyExits.values().next().value!)
    return
  }
  agents.set(event.id, { ...info, exited: true })
  changed()
})

// Après un rechargement, les infos restaurées peuvent être périmées (l'agent a pu finir pendant le
// rechargement) : le main fait foi. Une session sans ce terminal vivant est terminée.
async function reconcile() {
  if (agents.size === 0) return
  // Chaque mise à jour remplace l'objet : une entrée identique à celle du départ n'a rien reçu de plus récent
  // pendant l'appel ; les autres gardent leur état, plus frais que la réponse.
  const before = new Map(agents)
  const sessions = await window.wu.invoke('agents:list', {}).catch(() => [])
  for (const [terminalId, info] of agents) {
    const session = sessions.find((s) => s.id === info.sessionId)
    if (!session || before.get(terminalId) !== info) continue
    // Une reprise partage l'identifiant de session avec le volet d'origine.
    const stillAttached = session.terminalId === terminalId
    const exitedDuringReload = !info.exited && session.terminalId === null
    const state = stillAttached || exitedDuringReload ? session.state : info.state
    agents.set(terminalId, { ...info, state, exited: !stillAttached })
  }
  changed()
}
void reconcile()

export const agentStore = {
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version,
  get: (terminalId: string) => agents.get(terminalId),
  openPanes: () => [...agents].filter(([terminalId]) => terminalStore.hasPane(terminalId)),
  stateOf: (terminalId: string) => agents.get(terminalId)?.state,
  started(terminalId: string, info: Omit<AgentInfo, 'startedAt' | 'state' | 'exited'>, state: AgentState) {
    // Un événement a pu arriver avant la réponse de agents:start : il est plus récent, on le garde.
    const early = earlyStates.get(terminalId)
    earlyStates.delete(terminalId)
    const current = agents.get(terminalId)
    const latest = early?.sessionId === info.sessionId ? early : current
    const exited = earlyExits.delete(terminalId)
    agents.set(terminalId, {
      ...info, startedAt: Date.now(), state: latest?.sessionId === info.sessionId ? latest.state : state, exited,
    })
    changed()
  },
}

window.wu.onTaskAgentStarted(({ session, terminalId, branch }) => {
  const title = `${agentLabel[session.agent]} · ${branch}`
  agentStore.started(terminalId, { sessionId: session.id, agent: session.agent, title }, session.state)
  terminalStore.openAttachedTab(session.cwd, title, terminalId)
})

export function attachQuickAgent(session: QuickAgentStarted) {
  const title = `${agentLabel[session.agent]} · ${session.cwd.split('/').at(-1)}`
  agentStore.started(session.terminalId, { sessionId: session.id, agent: session.agent, title }, session.state)
  terminalStore.openAttachedTab(session.cwd, title, session.terminalId, true)
}

// DESIGN.md §3 : une icône et un libellé pour chaque état (la couleur seule ne suffit pas).
export const stateLabel: Record<AgentState, { text: string }> = {
  starting: { text: 'démarrage' },
  working: { text: 'travaille' },
  waiting: { text: 'attend une réponse' },
  done: { text: 'terminé' },
  error: { text: 'erreur' },
}

const agentTerminalSize = { cols: 120, rows: 30 }

export function requestAgentStart(
  terminalId: string,
  cwd: string,
  agent: AgentSession['agent'],
  prompt?: string,
  choice?: LaunchChoice,
  account?: string, // compte déclaré pour cet agent ; absent, le compte par défaut du CLI
): Promise<AgentSession> {
  return window.wu.invoke('agents:start', { terminalId, cwd, agent, prompt, ...choice, account, ...agentTerminalSize })
}

// Lance un agent dans un nouveau terminal ; renvoie l'id du terminal à ouvrir dans un onglet.
export async function startAgent(
  cwd: string,
  title: string,
  opts: { agent?: AgentSession['agent']; resumeOf?: string; prompt?: string; choice?: LaunchChoice; account?: string } = {},
): Promise<string> {
  const { agent = 'claude-code', resumeOf } = opts
  const terminalId = crypto.randomUUID()
  const session = resumeOf
    ? await window.wu.invoke('agents:resume', { sessionId: resumeOf, terminalId, ...agentTerminalSize })
    : await requestAgentStart(terminalId, cwd, agent, opts.prompt, opts.choice, opts.account)
  agentStore.started(terminalId, { sessionId: session.id, agent: session.agent, title: resumeOf ? resumedTitle(title) : title }, session.state)
  return terminalId
}

export async function startAgentTab(
  cwd: string, label: string, agent: AgentSession['agent'], choice?: LaunchChoice, account?: string,
): Promise<void> {
  const title = `${agentLabel[agent]} · ${label}`
  const terminalId = await startAgent(cwd, title, { agent, choice, account })
  terminalStore.openAttachedTab(cwd, title, terminalId, true)
}

export async function startOtherAgentCliTab(
  cwd: string, label: string, agent: (typeof otherAgentCliIds)[number],
): Promise<void> {
  const terminalId = crypto.randomUUID()
  const { command } = await window.wu.invoke('agents:launchCli', { terminalId, cwd, agent, cols: 120, rows: 30 })
  terminalStore.openAttachedTab(cwd, `${agent} · ${label} · ${command}`, terminalId, true)
}

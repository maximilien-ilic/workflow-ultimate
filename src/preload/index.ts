import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { ipcRequestSchemas } from '../shared/ipc'
import type { AutomationChanged } from '../shared/schedule'
import type {
  AgentDesktopEvent,
  AgentEvent,
  BrowserEvent,
  CommitProgress,
  OrchestrationChanged,
  QuickAgentStarted,
  IpcChannel,
  IpcRequest,
  IpcResponse,
  ShellAgentAction,
  TaskAgentStarted,
  TasksChanged,
  TerminalEvent,
} from '../shared/ipc'

const pendingShellActions: ShellAgentAction[] = []
let shellActionListener: ((action: ShellAgentAction) => void) | undefined
// Le main peut envoyer la première action avant que React ait enregistré les commandes.
ipcRenderer.on('shell:agent-action', (_event, action: ShellAgentAction) => {
  if (shellActionListener) shellActionListener(action)
  else pendingShellActions.push(action)
})

const api = {
  invoke: async <C extends IpcChannel>(channel: C, req: IpcRequest<C>): Promise<IpcResponse<C>> => {
    // Le type TypeScript disparaît dans le renderer. Seuls les canaux du contrat traversent le pont.
    if (typeof channel !== 'string' || !Object.hasOwn(ipcRequestSchemas, channel)) {
      throw new Error('Canal IPC non autorisé')
    }
    return ipcRenderer.invoke(channel, req)
  },
  // Chemin local d'un fichier ou dossier déposé (glisser-déposer) ; chaîne vide s'il n'en a pas.
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
  // Sortie et fin des terminaux, poussées par le main. Renvoie la fonction de désabonnement.
  onTerminalEvent: (listener: (event: TerminalEvent) => void): (() => void) => {
    const wrapped = (_: unknown, event: TerminalEvent) => listener(event)
    ipcRenderer.on('terminal:event', wrapped)
    return () => ipcRenderer.removeListener('terminal:event', wrapped)
  },
  onTerminalHistoryFlush: (listener: () => void): void => {
    ipcRenderer.on('terminal:flush-history', () => listener())
  },
  onAgentDesktopEvent: (listener: (event: AgentDesktopEvent) => void): (() => void) => {
    const wrapped = (_: unknown, event: AgentDesktopEvent) => listener(event)
    ipcRenderer.on('agents:desktop', wrapped)
    return () => ipcRenderer.removeListener('agents:desktop', wrapped)
  },
  onShellAgentAction: (listener: (action: ShellAgentAction) => void): (() => void) => {
    shellActionListener = listener
    for (const action of pendingShellActions.splice(0)) listener(action)
    return () => { shellActionListener = undefined }
  },
  onTasksChanged: (listener: (event: TasksChanged) => void): (() => void) => {
    const wrapped = (_: unknown, event: TasksChanged) => listener(event)
    ipcRenderer.on('tasks:changed', wrapped)
    return () => ipcRenderer.removeListener('tasks:changed', wrapped)
  },
  onCheckpointsChanged: (listener: (worktreePath: string) => void): (() => void) => {
    const wrapped = (_: unknown, worktreePath: string) => listener(worktreePath)
    ipcRenderer.on('checkpoints:changed', wrapped)
    return () => ipcRenderer.removeListener('checkpoints:changed', wrapped)
  },
  onAutomationChanged: (listener: (event: AutomationChanged) => void): (() => void) => {
    const wrapped = (_: unknown, event: AutomationChanged) => listener(event)
    ipcRenderer.on('automation:changed', wrapped)
    return () => ipcRenderer.removeListener('automation:changed', wrapped)
  },
  onOrchestrationChanged: (listener: (event: OrchestrationChanged) => void): (() => void) => {
    const wrapped = (_: unknown, event: OrchestrationChanged) => listener(event)
    ipcRenderer.on('orchestration:changed', wrapped)
    return () => ipcRenderer.removeListener('orchestration:changed', wrapped)
  },
  // Question, réponse ou escalade dans un run du projet donné.
  onRunsChanged: (listener: (projectId: string) => void): (() => void) => {
    const wrapped = (_: unknown, projectId: string) => listener(projectId)
    ipcRenderer.on('runs:changed', wrapped)
    return () => ipcRenderer.removeListener('runs:changed', wrapped)
  },
  // Porte de décision ouverte ou tranchée.
  onGatesChanged: (listener: () => void): (() => void) => {
    const wrapped = () => listener()
    ipcRenderer.on('gates:changed', wrapped)
    return () => ipcRenderer.removeListener('gates:changed', wrapped)
  },
  onTaskAgentStarted: (listener: (event: TaskAgentStarted) => void): (() => void) => {
    const wrapped = (_: unknown, event: TaskAgentStarted) => listener(event)
    ipcRenderer.on('tasks:agentStarted', wrapped)
    return () => ipcRenderer.removeListener('tasks:agentStarted', wrapped)
  },
  onQuickAgentStarted: (listener: (session: QuickAgentStarted) => void): void => {
    ipcRenderer.on('agents:quickStarted', (_event, session: QuickAgentStarted) => listener(session))
  },
  // Changements d'état des agents lancés par cette fenêtre.
  onAgentEvent: (listener: (event: AgentEvent) => void): (() => void) => {
    const wrapped = (_: unknown, event: AgentEvent) => listener(event)
    ipcRenderer.on('agent:event', wrapped)
    return () => ipcRenderer.removeListener('agent:event', wrapped)
  },
  onBrowserEvent: (listener: (event: BrowserEvent) => void): (() => void) => {
    const wrapped = (_: unknown, event: BrowserEvent) => listener(event)
    ipcRenderer.on('browser:event', wrapped)
    return () => ipcRenderer.removeListener('browser:event', wrapped)
  },
  onCommitProgress: (listener: (event: CommitProgress) => void): (() => void) => {
    const wrapped = (_: unknown, event: CommitProgress) => listener(event)
    ipcRenderer.on('review:commitProgress', wrapped)
    return () => ipcRenderer.removeListener('review:commitProgress', wrapped)
  },
}
export type WuApi = typeof api

contextBridge.exposeInMainWorld('wu', api)

import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  AgentDesktopEvent,
  AgentEvent,
  QuickAgentStarted,
  IpcChannel,
  IpcRequest,
  IpcResponse,
  TaskAgentStarted,
  TasksChanged,
  TerminalEvent,
} from '../shared/ipc'

const api = {
  invoke: <C extends IpcChannel>(channel: C, req: IpcRequest<C>): Promise<IpcResponse<C>> =>
    ipcRenderer.invoke(channel, req),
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
  onTasksChanged: (listener: (event: TasksChanged) => void): (() => void) => {
    const wrapped = (_: unknown, event: TasksChanged) => listener(event)
    ipcRenderer.on('tasks:changed', wrapped)
    return () => ipcRenderer.removeListener('tasks:changed', wrapped)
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
}
export type WuApi = typeof api

contextBridge.exposeInMainWorld('wu', api)

import { useEffect, useSyncExternalStore } from 'react'
import type { AgentSession } from '../../../shared/ipc'
import { noAgentAccounts, type AgentAccounts } from '../../../shared/settings'

type Agent = AgentSession['agent']

let accounts = noAgentAccounts
const listeners = new Set<() => void>()

export function setAccounts(next: AgentAccounts): void {
  accounts = next
  listeners.forEach((listener) => listener())
}

export const currentAccounts = () => accounts

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

// Un rejet peut venir après une écriture déjà faite (dossier non effacé) : on relit la liste du processus principal.
export async function saveAccounts(request: Promise<AgentAccounts>): Promise<string> {
  try {
    setAccounts(await request)
    return ''
  } catch (cause) {
    await window.wu.invoke('agents:accounts', {}).then(setAccounts, () => {})
    return (cause as Error).message || 'Enregistrement impossible.'
  }
}

export function useAccounts(): AgentAccounts {
  useEffect(() => {
    window.wu.invoke('agents:accounts', {}).then(setAccounts, () => {})
  }, [])
  return useSyncExternalStore(subscribe, () => accounts)
}

// Valeur d'un <select> qui mélange les comptes des deux agents ; '' : compte par défaut du CLI.
export const accountChoice = (agent: Agent, id: string) => `${agent}:${id}`

// Un compte supprimé depuis le choix n'est plus proposé : l'agent garde son compte par défaut.
export function launchAccount(choice: string, agent: Agent, declared: AgentAccounts): string | undefined {
  return declared[agent].find(({ id }) => accountChoice(agent, id) === choice)?.id
}

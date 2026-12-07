import type { PromptSendResult } from '../../../shared/ipc'
import { commandRegistry } from '../palette/commands'

// Prompt en cours de préparation, partagé entre « Corriger cette erreur » et la vue des agents.
let draft = { text: '' }
type Batch = { sending: boolean; results: (PromptSendResult & { title: string })[]; error: string }
// L’envoi et son résultat survivent à la fermeture du dernier volet d’agent.
let batch: Batch = { sending: false, results: [], error: '' }
const listeners = new Set<() => void>()

export const promptDraft = {
  get: () => draft,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  set(value: string) {
    draft = { text: value }
    listeners.forEach((listener) => listener())
  },
  getBatch: () => batch,
  setBatch(value: Partial<Batch>) {
    batch = { ...batch, ...value }
    listeners.forEach((listener) => listener())
  },
}

// Prépare le prompt puis ouvre la vue des agents : rien n'est envoyé sans une action explicite.
export function prepareInAgentOverview(prompt: string): void {
  promptDraft.set(prompt)
  commandRegistry.getCommands().find(({ id }) => id === 'agents.overview')?.run()
}

import { commandRegistry } from '../palette/commands'

// Prompt en cours de préparation, partagé entre « Corriger cette erreur » et la vue des agents.
let draft = { text: '' }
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
}

// Prépare le prompt puis ouvre la vue des agents : rien n'est envoyé sans une action explicite.
export function prepareInAgentOverview(prompt: string): void {
  promptDraft.set(prompt)
  commandRegistry.getCommands().find(({ id }) => id === 'agents.overview')?.run()
}

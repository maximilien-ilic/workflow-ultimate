import type { AgentActivity, AgentBubble, AgentState } from '../../../shared/ipc'

export type ShownBubble = { kind: AgentBubble['kind'] | 'auto'; text: string }

const stateSpeech: Record<Exclude<AgentState, 'working'>, string> = {
  starting: 'J’arrive',
  waiting: 'J’attends ta réponse',
  done: 'Terminé, je souffle',
  error: 'Je suis bloqué',
}

const activitySpeech: Record<AgentActivity, string> = {
  code: 'Je pose la suite',
  tests: 'On vérifie tout ça',
  review: 'Je relis calmement',
  other: 'Je m’en occupe',
}

// Phrases fixes tirées de l'état et de l'activité : jamais le contenu du terminal.
export function autoSpeech(state: AgentState, activity?: AgentActivity) {
  return state === 'working' ? activitySpeech[activity ?? 'other'] : stateSpeech[state]
}

// Une réponse attendue ou une erreur passe avant les notes de l'utilisateur.
export function shownBubble(
  state: AgentState,
  activity: AgentActivity | undefined,
  notes: readonly AgentBubble[],
): ShownBubble {
  const note = notes.at(-1)
  if (note && state !== 'waiting' && state !== 'error') return { kind: note.kind, text: note.text }
  return { kind: 'auto', text: autoSpeech(state, activity) }
}

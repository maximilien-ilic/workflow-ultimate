import type { Checkpoint } from '../../../shared/ipc'

export type LoadedCheckpoints = { sessionId: string; points: Checkpoint[]; unsaved: boolean }

// Les points chargés pour une autre session ne sont pas actionnables : leur numéro peut exister dans les deux.
export const pointsOfSession = (loaded: LoadedCheckpoints | null, sessionId: string) =>
  loaded?.sessionId === sessionId ? loaded : null

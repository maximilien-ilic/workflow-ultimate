export type ScheduledKind = 'prompt' | 'resume'
export type ScheduledState = 'pending' | 'sent' | 'missed' | 'failed' | 'cancelled'
// Fin du tour de l'agent après un envoi réussi.
export type ScheduledResult = 'done' | 'error' | 'interrupted'
export type ScheduledPrompt = {
  id: number
  sessionId: string
  kind: ScheduledKind
  prompt: string
  runAt: number
  createdAt: number
  state: ScheduledState
  detail: string | null
  // Exécution : début de l'envoi, fin (envoi échoué ou tour de l'agent fini) et résultat du tour.
  startedAt: number | null
  endedAt: number | null
  result: ScheduledResult | null
}

// Événements locaux résumés au retour de l'utilisateur.
export type ActivityKind = 'question' | 'done' | 'error' | 'pr' | 'ci'
export type AwayItem = { id: number; at: number; kind: ActivityKind; subject: string }
export type AwaySummary = { since: number; counts: Record<ActivityKind, number>; items: AwayItem[] }

// Poussé au renderer : il relit alors le quota ou les envois programmés.
export type AutomationChanged = { kind: 'credits' | 'schedule' }

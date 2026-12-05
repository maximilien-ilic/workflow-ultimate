export type ScheduledKind = 'prompt' | 'resume'
export type ScheduledState = 'pending' | 'sent' | 'missed' | 'failed' | 'cancelled'
export type ScheduledPrompt = {
  id: number
  sessionId: string
  kind: ScheduledKind
  prompt: string
  runAt: number
  createdAt: number
  state: ScheduledState
  detail: string | null
}

// Événements locaux résumés au retour de l'utilisateur.
export type ActivityKind = 'question' | 'done' | 'error' | 'pr' | 'ci'
export type AwayItem = { id: number; at: number; kind: ActivityKind; subject: string }
export type AwaySummary = { since: number; counts: Record<ActivityKind, number>; items: AwayItem[] }

// Poussé au renderer : il relit alors le quota ou les envois programmés.
export type AutomationChanged = { kind: 'credits' | 'schedule' }

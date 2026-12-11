import type { QuotaWindow } from '../../../shared/credits'
import type { AwayItem, AwaySummary, ScheduledPrompt, ScheduledResult } from '../../../shared/schedule'

const MINUTES_PER_HOUR = 60
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR
const MS_PER_SECOND = 1000
const SECONDS_PER_MINUTE = 60

export function windowLabel({ windowMinutes }: QuotaWindow): string {
  if (!windowMinutes) return 'Fenêtre'
  if (windowMinutes % MINUTES_PER_DAY === 0) return `${windowMinutes / MINUTES_PER_DAY} j`
  if (windowMinutes % MINUTES_PER_HOUR === 0) return `${windowMinutes / MINUTES_PER_HOUR} h`
  return `${windowMinutes} min`
}

export const formatTime = (ms: number): string =>
  new Date(ms).toLocaleString('fr-FR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })

export const scheduledStateLabel: Record<ScheduledPrompt['state'], string> = {
  pending: 'En attente',
  sent: 'Envoyé',
  missed: 'Manqué',
  failed: 'Échec',
  cancelled: 'Annulé',
}

const resultLabel: Record<ScheduledResult, string> = {
  done: 'Terminé',
  error: 'Erreur',
  interrupted: 'Interrompu',
}

// Prompt parti, tour de l'agent pas encore fini (un envoi antérieur à l'historique n'a pas de début).
export const isRunning = ({ state, startedAt, endedAt }: ScheduledPrompt): boolean =>
  state === 'sent' && startedAt !== null && endedAt === null

export function executionLabel(item: ScheduledPrompt): string {
  if (isRunning(item)) return 'En cours'
  return item.result ? resultLabel[item.result] : scheduledStateLabel[item.state]
}

export function durationLabel(startedAt: number, endedAt: number): string {
  const seconds = Math.round((endedAt - startedAt) / MS_PER_SECOND)
  return seconds < SECONDS_PER_MINUTE ? `${seconds} s` : `${Math.round(seconds / SECONDS_PER_MINUTE)} min`
}

export const awayKindLabel: Record<AwayItem['kind'], string> = {
  question: 'Question',
  done: 'Terminé',
  error: 'Erreur',
  pr: 'PR',
  ci: 'CI',
}

// Valeur d'un <input type="datetime-local"> (heure locale, sans fuseau) → ms epoch ; NaN si vide ou invalide.
export const parseLocalDateTime = (value: string): number => (value ? new Date(value).getTime() : Number.NaN)

export function automationErrorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(cause)
}

export function awayCountsLabel({ question, done, error, pr, ci }: AwaySummary['counts']): string {
  return `${question} ${question > 1 ? 'questions' : 'question'} · ${done} ${done > 1 ? 'terminés' : 'terminé'} · `
    + `${error} ${error > 1 ? 'erreurs' : 'erreur'} · ${pr} PR · ${ci} CI`
}

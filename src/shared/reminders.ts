import { z } from 'zod'

// Délais par défaut des rappels ; l'utilisateur les règle dans « Rappels intelligents ».
export const DEFAULT_STALL_MINUTES = 45
export const DEFAULT_WAITING_MINUTES = 10
export const MIN_REMINDER_MINUTES = 1
export const MAX_REMINDER_MINUTES = 24 * 60

const delay = z.number().int().min(MIN_REMINDER_MINUTES).max(MAX_REMINDER_MINUTES)
export const remindersSchema = z.strictObject({
  enabled: z.boolean(),
  // Rien n'a avancé sur les quêtes en cours depuis ce délai.
  stallMinutes: delay,
  // Un agent attend une réponse depuis ce délai.
  waitingMinutes: delay,
})
export type RemindersSettings = z.output<typeof remindersSchema>

export const defaultReminders: RemindersSettings = {
  enabled: true,
  stallMinutes: DEFAULT_STALL_MINUTES,
  waitingMinutes: DEFAULT_WAITING_MINUTES,
}

// Quota d'un agent : fenêtres glissantes (5 h, 7 j…) annoncées par le CLI ou son serveur local.
export type QuotaWindow = { usedPercent: number; resetsAt: number | null; windowMinutes: number | null }
export type CreditsAgent = 'claude-code' | 'codex'
export type AgentCredits =
  | { agent: CreditsAgent; status: 'known'; windows: QuotaWindow[]; checkedAt: number }
  | { agent: CreditsAgent; status: 'unknown'; reason: string; checkedAt: number | null }

export type CreditLevel = 'sufficient' | 'low' | 'exhausted'
export const EXHAUSTED_PERCENT = 100
export const LOW_PERCENT = 80

export function creditLevel(windows: QuotaWindow[]): CreditLevel {
  const used = Math.max(...windows.map((w) => w.usedPercent))
  if (used >= EXHAUSTED_PERCENT) return 'exhausted'
  return used >= LOW_PERCENT ? 'low' : 'sufficient'
}

// Heure (ms) à laquelle la dernière fenêtre épuisée se renouvelle ; null si le quota n'est pas épuisé ou l'heure inconnue.
export function exhaustedUntil(credits: AgentCredits): number | null {
  if (credits.status !== 'known') return null
  const resets = credits.windows.filter((w) => w.usedPercent >= EXHAUSTED_PERCENT).map((w) => w.resetsAt)
  if (resets.length === 0 || resets.includes(null)) return null
  return Math.max(...(resets as number[]))
}

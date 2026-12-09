import type { AwaySummary } from './schedule'

// Le « boss » est le jalon GitHub ouvert le plus proche. Une « quête proposée » est une tâche à faire du tableau suggérée pour
// la journée ; les quêtes sont les tâches en cours.
export type Boss = { title: string; url: string; closed: number; total: number }
export type ProposedQuest = { id: number; title: string }

export type MorningBriefing = {
  // Faux une fois le briefing acquitté aujourd'hui.
  due: boolean
  // Instant à partir duquel le briefing a lu le journal : « Briefing lu » acquitte jusque-là, pas jusqu'au clic.
  computedAt: number
  away: AwaySummary
  boss: Boss | null
  bossError: string | null
  proposedQuests: ProposedQuest[]
}

export type EveningReview = {
  done: string[]
  blocked: string[]
  lever: string | null
  text: string
  // Note du jour où le bilan peut être écrit (mémoire configurée), sinon null : le bilan est seulement affiché.
  target: string | null
  // Chemin de la note une fois le bilan écrit sur demande.
  note: string | null
  noteError: string | null
}

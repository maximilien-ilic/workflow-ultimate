import type { AwaySummary } from './schedule'

// Le « boss » est le jalon GitHub ouvert le plus proche ; une « quête » est une tâche à faire du tableau.
export type Boss = { title: string; url: string; closed: number; total: number }
export type Quest = { id: number; title: string }

export type MorningBriefing = {
  // Faux une fois le briefing acquitté aujourd'hui.
  due: boolean
  away: AwaySummary
  boss: Boss | null
  bossError: string | null
  quests: Quest[]
}

export type EveningReview = {
  done: string[]
  blocked: string[]
  lever: string | null
  text: string
  // Chemin de la note du jour si la mémoire est configurée ; sinon le bilan est seulement affiché.
  note: string | null
  noteError: string | null
}

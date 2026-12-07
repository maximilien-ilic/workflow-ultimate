import { randomUUID } from 'node:crypto'
import type { MigrationRow } from '../../../shared/ipc'

// Une analyse non appliquée est oubliée après ce délai, et on n'en garde qu'un nombre borné.
export const PLAN_TTL_MS = 30 * 60_000
const MAX_PLANS = 20
const NO_PLAN = 'Analyse inconnue, expirée ou déjà appliquée : relancez l’analyse.'

type Analysed = { projectId: string; baseRevision: string; rows: MigrationRow[] }

// La carte analysée reste dans le main : le renderer ne renvoie qu'un identifiant opaque et des index de lignes.
export function createPlanStore(now: () => number = Date.now) {
  const plans = new Map<string, Analysed & { expiresAt: number }>()
  return {
    save(analysed: Analysed): string {
      for (const [id, plan] of plans) if (plan.expiresAt <= now()) plans.delete(id)
      while (plans.size >= MAX_PLANS) plans.delete(plans.keys().next().value!)
      const id = randomUUID()
      plans.set(id, { ...analysed, expiresAt: now() + PLAN_TTL_MS })
      return id
    },
    // Une seule application : l'analyse est consommée même si la sélection est ensuite refusée.
    take(planId: string, projectId: string): Analysed {
      const plan = plans.get(planId)
      plans.delete(planId)
      if (!plan || plan.expiresAt <= now() || plan.projectId !== projectId) throw new Error(NO_PLAN)
      const { projectId: owner, baseRevision, rows } = plan
      return { projectId: owner, baseRevision, rows }
    },
  }
}

export function selectRows(rows: MigrationRow[], indexes: number[]): MigrationRow[] {
  const unique = new Set(indexes)
  if (!indexes.length || unique.size !== indexes.length) throw new Error('Sélection invalide : aucune ligne, ou une ligne choisie deux fois.')
  const unknown = indexes.find((index) => !Number.isInteger(index) || index < 0 || index >= rows.length)
  if (unknown !== undefined) throw new Error(`Sélection invalide : la ligne ${unknown} n’existe pas dans la carte analysée.`)
  return rows.filter((_, index) => unique.has(index))
}

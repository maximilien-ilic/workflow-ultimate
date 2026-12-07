import type { DatabaseSync } from 'node:sqlite'
import type { AgentKind } from '../agents/socket'
import { handle } from '../shell/ipc'
import { checkedProjectPath } from './registry'
import { applyRestructure } from './restructure-apply'
import { planRestructure } from './restructure-plan'
import { createPlanStore, selectRows } from './restructure-plans'

// Le plan est une proposition en lecture seule, gardée ici. « restructureApply » n'accepte que son identifiant et des
// index de lignes : il n'écrit (sur une branche neuve) que des lignes de la carte analysée, sur son SHA, une seule fois.
export function registerRestructureHandlers(db: DatabaseSync, bins: Record<AgentKind, string>, workspaces: () => string): void {
  const plans = createPlanStore()
  handle('projects:restructurePlan', async ({ projectId, agent }) => {
    const { baseRevision, rows } = await planRestructure(await checkedProjectPath(db, projectId), agent, bins)
    return { planId: plans.save({ projectId, baseRevision, rows }), rows }
  })
  handle('projects:restructureApply', async ({ projectId, planId, indexes }) => {
    const repo = await checkedProjectPath(db, projectId)
    const plan = plans.take(planId, projectId)
    return applyRestructure(repo, workspaces(), plan.baseRevision, selectRows(plan.rows, indexes))
  })
}

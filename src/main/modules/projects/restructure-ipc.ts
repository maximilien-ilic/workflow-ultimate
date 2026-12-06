import type { DatabaseSync } from 'node:sqlite'
import type { AgentKind } from '../agents/socket'
import { handle } from '../shell/ipc'
import { applyRestructure } from './restructure-apply'
import { planRestructure } from './restructure-plan'
import { checkedProjectPath } from './registry'

// Le plan est une proposition en lecture seule ; seul « restructureApply », envoyé après validation, écrit (sur une branche neuve).
export function registerRestructureHandlers(db: DatabaseSync, bins: Record<AgentKind, string>, workspaces: () => string): void {
  handle('projects:restructurePlan', async ({ projectId, agent }) =>
    planRestructure(await checkedProjectPath(db, projectId), agent, bins))
  handle('projects:restructureApply', async ({ projectId, baseRevision, rows }) =>
    applyRestructure(await checkedProjectPath(db, projectId), workspaces(), baseRevision, rows))
}

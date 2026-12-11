import type { DatabaseSync } from 'node:sqlite'
import type { AgentHookId } from '../../../shared/agent-hooks'
import { repoInfo } from '../projects/registry'
import { readDisabledHooks } from '../shell/settings'

// Un worktree partage le dossier git de son projet : il suit les mêmes réglages.
export const projectHooks = (db: DatabaseSync) => async (cwd: string): Promise<AgentHookId[]> => {
  const info = await repoInfo(cwd).catch(() => null)
  const row = info && db.prepare('SELECT id FROM projects WHERE git_dir = ?').get(info.gitDir)
  return row ? readDisabledHooks(String(row.id)) : []
}

import { shell } from 'electron'
import type { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { checkedProjectPath } from '../projects/registry'
import { dataDir } from '../shell/db'
import { handle } from '../shell/ipc'
import { createKnowledgeMap } from './knowledge-map'

// Les cartes vivent dans le dossier de données de l'appli, jamais dans le repo du projet.
export function registerKnowledgeHandlers(db: DatabaseSync, bin: string) {
  const map = createKnowledgeMap({
    bin,
    root: join(dataDir(), 'knowledge'),
    projectPath: (projectId) => checkedProjectPath(db, projectId),
  })
  handle('knowledge:build', async ({ projectId }) => {
    await map.build(projectId)
    return null
  })
  handle('knowledge:open', async ({ projectId }) => {
    await map.open(projectId, (path) => shell.openPath(path))
    return null
  })
  return { rebuildIfBuilt: map.rebuildIfBuilt }
}

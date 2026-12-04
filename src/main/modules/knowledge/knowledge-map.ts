import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { buildGraph } from './graphify'

type Options = { bin: string; root: string; projectPath: (projectId: string) => Promise<string> }

const exists = (path: string) => access(path).then(() => true, () => false)

// Une seule construction à la fois dans toute l'appli ; une demande pour un projet déjà en file rejoint la première.
export function createKnowledgeMap({ bin, root, projectPath }: Options) {
  let tail: Promise<unknown> = Promise.resolve()
  const pending = new Map<string, Promise<void>>()
  const outDir = (projectId: string) => join(root, projectId)
  const graphDir = (projectId: string) => join(outDir(projectId), 'graphify-out')

  function build(projectId: string, background = false): Promise<void> {
    const queued = pending.get(projectId)
    if (queued) return queued
    const run = tail
      .then(async () => buildGraph({ bin, projectPath: await projectPath(projectId), outDir: outDir(projectId), background }))
      .finally(() => pending.delete(projectId))
    tail = run.catch(() => undefined)
    pending.set(projectId, run)
    return run
  }

  // Le HTML interactif d'abord, le rapport à défaut ; null si aucune carte n'a été construite.
  async function openable(projectId: string): Promise<string | null> {
    for (const name of ['graph.html', 'GRAPH_REPORT.md']) {
      const path = join(graphDir(projectId), name)
      if (await exists(path)) return path
    }
    return null
  }

  // `openPath` renvoie un message d'erreur, ou une chaîne vide quand le système a ouvert le fichier (shell.openPath).
  async function open(projectId: string, openPath: (path: string) => Promise<string>): Promise<void> {
    const path = await openable(projectId)
    if (!path) throw new Error('Aucune carte pour ce projet. Construisez d’abord la carte du projet.')
    const failure = await openPath(path)
    if (failure) throw new Error(`Impossible d’ouvrir la carte : ${failure}`)
  }

  // Reconstruction après une PR fusionnée : seulement pour une carte déjà construite, sans alerte en cas d'échec.
  async function rebuildIfBuilt(projectId: string): Promise<void> {
    if (!(await exists(join(graphDir(projectId), 'graph.json')))) return
    await build(projectId, true).catch((error: unknown) =>
      console.warn(`Carte du projet ${projectId} non reconstruite : ${(error as Error).message}`))
  }

  return { build, open, openable, rebuildIfBuilt }
}

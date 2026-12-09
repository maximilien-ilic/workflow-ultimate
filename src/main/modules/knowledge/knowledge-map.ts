import { execFile } from 'node:child_process'
import { access, mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { remoteGitEnv, runGit } from '../projects/git-env'
import { BACKGROUND_NICE, buildGraph, GRAPHIFY_TIMEOUT_MS, remainingTime } from './graphify'

type Options = { bin: string; root: string; projectPath: (projectId: string) => Promise<string> }

const exists = (path: string) => access(path).then(() => true, () => false)
const PREVIOUS_SUFFIX = '.old'

// L'ancienne carte est mise de côté puis restaurée si la nouvelle ne peut pas prendre sa place.
async function replaceGraph(built: string, graph: string): Promise<void> {
  const previous = graph + PREVIOUS_SUFFIX
  await rm(previous, { recursive: true, force: true })
  const hadGraph = await exists(graph)
  if (hadGraph) await rename(graph, previous)
  try {
    await rename(built, graph)
  } catch (error) {
    if (hadGraph) await rename(previous, graph)
    throw error
  }
  await rm(previous, { recursive: true, force: true })
}

// Après un plantage entre les deux renommages, seule la carte mise de côté existe : elle reprend sa place.
// À côté d'une carte en place, la copie mise de côté est obsolète.
async function recoverGraph(graph: string): Promise<void> {
  const previous = graph + PREVIOUS_SUFFIX
  if (!(await exists(previous))) return
  if (await exists(graph)) await rm(previous, { recursive: true, force: true })
  else await rename(previous, graph)
}

// Résout aussi les liens parmi les ancêtres d'une destination qui n'existe pas encore.
async function realDestination(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(path) === path) throw error
    return join(await realDestination(dirname(path)), basename(path))
  }
}

function contains(parent: string, path: string): boolean {
  const suffix = relative(parent, path)
  return !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith(`..${sep}`)
}

async function outputOutsideRepo(outDir: string, repo: string): Promise<string> {
  const destination = await realDestination(resolve(outDir))
  if (contains(repo, destination) || contains(join(destination, 'graphify-out'), repo)) {
    throw new Error('Choisissez un dossier de données hors du dépôt pour construire la carte.')
  }
  return destination
}

const exec = promisify(execFile)

async function fetchDefaultBranch(repo: string, snapshot: string, deadline: number): Promise<void> {
  const url = await runGit(repo, ['remote', 'get-url', 'origin'], remainingTime(deadline))
  try {
    // clone récupère le HEAD annoncé par origin, y compris si sa branche par défaut a changé.
    const clone = ['git', 'clone', '--depth=1', '--no-tags', '--no-local', '--', url, snapshot]
    await exec('nice', ['-n', BACKGROUND_NICE, ...clone], {
      cwd: repo,
      env: remoteGitEnv(),
      timeout: remainingTime(deadline),
      killSignal: 'SIGKILL',
    })
    await runGit(snapshot, ['rev-parse', '--verify', 'HEAD'], remainingTime(deadline))
  } catch (error) {
    remainingTime(deadline)
    throw new Error('Impossible de récupérer la branche par défaut du dépôt distant.', { cause: error })
  }
}

// Une seule construction à la fois dans toute l'appli.
export function createKnowledgeMap({ bin, root, projectPath }: Options) {
  let tail: Promise<unknown> = Promise.resolve()
  const pending = new Map<string, Promise<void>>()
  const outDir = (projectId: string) => join(root, projectId)
  const graphDir = (projectId: string) => join(outDir(projectId), 'graphify-out')
  // Remplacement et reprise de la carte ne s'entrelacent jamais : une lecture n'annule pas un remplacement en cours.
  let swaps: Promise<unknown> = Promise.resolve()
  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const run = swaps.then(task)
    swaps = run.catch(() => undefined)
    return run
  }
  // Une lecture tente la reprise sans jamais échouer à cause d'elle.
  const recoverQuietly = (projectId: string) => recoverGraph(graphDir(projectId)).catch(() => undefined)

  async function construct(projectId: string, background: boolean): Promise<void> {
    const deadline = performance.now() + GRAPHIFY_TIMEOUT_MS
    const repo = await realpath(await projectPath(projectId))
    const destination = await outputOutsideRepo(outDir(projectId), repo)
    await mkdir(destination, { recursive: true })
    const graph = join(destination, 'graphify-out')
    await exclusive(() => recoverGraph(graph))
    const staging = await mkdtemp(join(destination, 'build-'))
    try {
      const source = background ? join(staging, 'source') : repo
      if (background) await fetchDefaultBranch(repo, source, deadline)
      await buildGraph({ bin, projectPath: source, outDir: staging, background }, deadline)
      const built = join(staging, 'graphify-out')
      await access(join(built, 'graph.json'))
      remainingTime(deadline)
      await exclusive(() => replaceGraph(built, graph))
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  }

  function build(projectId: string, background = false): Promise<void> {
    const key = `${background}:${projectId}`
    const queued = pending.get(key)
    if (queued) return queued
    const run = tail.then(async () => {
      // Une fusion détectée pendant la reconstruction doit déclencher une nouvelle récupération.
      if (background) pending.delete(key)
      try {
        await construct(projectId, background)
      } finally {
        if (!background) pending.delete(key)
      }
    })
    tail = run.catch(() => undefined)
    pending.set(key, run)
    return run
  }

  // Le HTML interactif d'abord, le rapport à défaut ; null si aucune carte n'a été construite.
  // Sous le verrou : un remplacement ne peut pas retirer la carte entre la reprise et la vérification.
  function openable(projectId: string): Promise<string | null> {
    return exclusive(async () => {
      await recoverQuietly(projectId)
      for (const name of ['graph.html', 'GRAPH_REPORT.md']) {
        const path = join(graphDir(projectId), name)
        if (await exists(path)) return path
      }
      return null
    })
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
    await exclusive(() => recoverQuietly(projectId))
    if (!(await exists(join(graphDir(projectId), 'graph.json')))) return
    await build(projectId, true).catch((error: unknown) =>
      console.warn(`Carte du projet ${projectId} non reconstruite : ${(error as Error).message}`))
  }

  return { build, open, openable, rebuildIfBuilt }
}

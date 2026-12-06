import { execFile } from 'node:child_process'
import { lstat, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { promisify } from 'node:util'
import { gitEnv, NO_FSMONITOR, readGitPrefix, runGit } from '../projects/git-env'
import { whileRestoring } from '../projects/worktree-busy'
import { insideWorktree, parseNameStatus, type ChangedFile } from './changes'

const exec = promisify(execFile)

// Nombre de points de reprise conservés par session ; les plus anciens sont supprimés.
export const MAX_CHECKPOINTS = 20
// Taille maximale du patch renvoyé au renderer.
const MAX_PATCH_CHARS = 200_000
const MAX_PATCH_BYTES = 4 * (MAX_PATCH_CHARS + 1)
// Un `git add -A` sur un gros worktree peut dépasser le délai par défaut de runGit.
const SNAPSHOT_TIMEOUT_MS = 60_000
const REF_PREFIX = 'refs/wu/checkpoints'
const SESSION_ID = /^[0-9a-f-]{36}$/
const CHECKPOINT_ID = /^\d{6}$/
const ID_WIDTH = 6
const IDENTITY = { name: 'Workflow Ultimate', email: 'checkpoints@workflow-ultimate.invalid' }

export type Checkpoint = { id: string; sha: string; createdAt: number }

// Un seul instantané ou une seule restauration à la fois par dépôt.
const locks = new Map<string, Promise<unknown>>()
function serialized<T>(root: string, task: () => Promise<T>): Promise<T> {
  const run = (locks.get(root) ?? Promise.resolve()).then(task, task)
  const tail = run.catch(() => undefined)
  locks.set(root, tail)
  void tail.then(() => locks.get(root) === tail && locks.delete(root))
  return run
}

function checkedSession(sessionId: string): string {
  if (!SESSION_ID.test(sessionId)) throw new Error('Identifiant de session invalide')
  return sessionId
}

const refPrefix = (sessionId: string) => `${REF_PREFIX}/${checkedSession(sessionId)}`

// Identité fixe : un dépôt ou une machine sans user.name ne doit pas empêcher d'enregistrer un point.
async function gitWithIndex(root: string, index: string | undefined, args: string[]): Promise<string> {
  const { stdout } = await exec('git', ['-C', root, ...NO_FSMONITOR, '-c', 'commit.gpgsign=false', ...args], {
    timeout: SNAPSHOT_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
    env: {
      ...gitEnv(),
      ...(index && { GIT_INDEX_FILE: index }),
      GIT_AUTHOR_NAME: IDENTITY.name,
      GIT_AUTHOR_EMAIL: IDENTITY.email,
      GIT_COMMITTER_NAME: IDENTITY.name,
      GIT_COMMITTER_EMAIL: IDENTITY.email,
    },
  })
  return stdout.trim()
}

async function withTemporaryIndex<T>(task: (index: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'wu-checkpoint-'))
  try {
    return await task(join(directory, 'index'))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

// Toute lecture ou écriture git du module désactive fsmonitor, comme les autres lectures automatiques.
const git = (cwd: string, args: string[], timeout?: number) => runGit(cwd, [...NO_FSMONITOR, ...args], timeout)

const gitRoot = (worktree: string) => git(worktree, ['rev-parse', '--show-toplevel'])

async function headCommit(root: string): Promise<string | null> {
  return git(root, ['rev-parse', '--verify', '-q', 'HEAD']).catch(() => null)
}

// Arbre de l'état du dossier de travail (suivis et non suivis non ignorés), calculé dans un index
// temporaire : l'index réel, la branche et le stash ne sont jamais touchés.
async function snapshotTree(root: string): Promise<string> {
  const head = await headCommit(root)
  return withTemporaryIndex(async (index) => {
    if (head) await gitWithIndex(root, index, ['read-tree', head])
    await gitWithIndex(root, index, ['add', '-A', '--', '.'])
    return gitWithIndex(root, index, ['write-tree'])
  })
}

async function listPoints(root: string, sessionId: string): Promise<Checkpoint[]> {
  const raw = await git(root, [
    'for-each-ref', '--sort=-refname',
    '--format=%(refname:lstrip=4)%00%(objectname)%00%(committerdate:unix)', `${refPrefix(sessionId)}/`,
  ])
  return raw.split('\n').filter(Boolean).map((line) => {
    const [id = '', sha = '', seconds = '0'] = line.split('\0')
    return { id, sha, createdAt: Number(seconds) * 1000 }
  })
}

const treeOf = (root: string, sha: string) => git(root, ['rev-parse', `${sha}^{tree}`])

export async function listCheckpoints(worktree: string, sessionId: string): Promise<Checkpoint[]> {
  return listPoints(await gitRoot(worktree), sessionId)
}

async function pointNamed(root: string, sessionId: string, id: string): Promise<Checkpoint> {
  const point = CHECKPOINT_ID.test(id) ? (await listPoints(root, sessionId)).find((p) => p.id === id) : undefined
  if (!point) throw new Error('Point de reprise introuvable')
  return point
}

// Vrai si le dossier de travail diffère du dernier point : une restauration perdrait ces changements.
export async function hasUnsavedChanges(worktree: string, sessionId: string): Promise<boolean> {
  const root = await gitRoot(worktree)
  const [latest] = await listPoints(root, sessionId)
  return latest ? (await snapshotTree(root)) !== (await treeOf(root, latest.sha)) : false
}

export async function prepareCheckpointRestore(worktree: string, sessionId: string, id: string) {
  const root = await gitRoot(worktree)
  const points = await listPoints(root, sessionId)
  const [latest] = points
  if (!latest || !points.some((point) => point.id === id)) throw new Error('Point de reprise introuvable')
  const [expectedTree, savedTree] = await Promise.all([snapshotTree(root), treeOf(root, latest.sha)])
  return { expectedTree, unsaved: expectedTree !== savedTree }
}

async function pruneOldPoints(root: string, sessionId: string): Promise<void> {
  const points = await listPoints(root, sessionId)
  for (const { id } of points.slice(MAX_CHECKPOINTS))
    await git(root, ['update-ref', '-d', `${refPrefix(sessionId)}/${id}`])
}

// Enregistre l'état du worktree ; renvoie null s'il est identique au dernier point.
export function createCheckpoint(worktree: string, sessionId: string): Promise<Checkpoint | null> {
  const prefix = refPrefix(sessionId)
  return gitRoot(worktree).then((root) => serialized(root, async () => {
    const [tree, [latest], head] = await Promise.all([
      snapshotTree(root), listPoints(root, sessionId), headCommit(root),
    ])
    if (latest && (await treeOf(root, latest.sha)) === tree) return null
    const message = `wu checkpoint\n\nsession ${sessionId}\nhead ${head ?? 'none'}`
    const sha = await gitWithIndex(root, undefined, ['commit-tree', tree, '-m', message])
    const id = String(Number(latest?.id ?? 0) + 1).padStart(ID_WIDTH, '0')
    await git(root, ['update-ref', `${prefix}/${id}`, sha, ''])
    await pruneOldPoints(root, sessionId)
    return { id, sha, createdAt: Date.now() }
  }))
}

// Ce que la restauration changerait : le dossier de travail actuel comparé au point.
export async function checkpointDiff(
  worktree: string, sessionId: string, id: string,
): Promise<{ files: ChangedFile[]; patch: string; truncated: boolean }> {
  const root = await gitRoot(worktree)
  const point = await pointNamed(root, sessionId, id)
  const current = await snapshotTree(root)
  const diffArgs = (...flags: string[]) =>
    ['diff', '--no-ext-diff', '--no-textconv', '-M', ...flags, current, point.sha, '--']
  const [names, prefix] = await Promise.all([
    git(root, diffArgs('--name-status', '-z')),
    readGitPrefix(root, [...NO_FSMONITOR, ...diffArgs('--no-color')], MAX_PATCH_BYTES),
  ])
  const patch = prefix.truncated ? prefix.patch : prefix.patch.replace(/\n$/, '')
  return {
    files: parseNameStatus(names),
    patch: patch.slice(0, MAX_PATCH_CHARS),
    truncated: prefix.truncated || patch.length > MAX_PATCH_CHARS,
  }
}

// Supprime un fichier ajouté depuis le point, sans suivre un lien symbolique qui sortirait du worktree.
async function removeAdded(root: string, path: string): Promise<void> {
  const full = join(root, insideWorktree(root, path))
  const info = await lstat(full).catch(() => null)
  if (!info || info.isDirectory()) return
  const parent = await realpath(join(full, '..'))
  if (parent !== root && !parent.startsWith(root + sep)) return
  await rm(full, { force: true })
}

// Chemins ignorés (absents de l'instantané) que l'écriture du point écraserait : un fichier du point sur un
// dossier ignoré, un dossier du point sur un fichier ignoré, ou le même chemin.
async function ignoredConflicts(root: string, currentTree: string, pointSha: string): Promise<string[]> {
  const ignored = await withTemporaryIndex(async (index) => {
    await gitWithIndex(root, index, ['read-tree', currentTree])
    const raw = await gitWithIndex(root, index, ['ls-files', '-o', '-i', '--exclude-standard', '--directory', '-z'])
    return raw.split('\0').filter(Boolean).map((path) => path.replace(/\/$/, ''))
  })
  if (ignored.length === 0) return []
  const files = new Set((await git(root, ['ls-tree', '-r', '--name-only', '-z', pointSha])).split('\0').filter(Boolean))
  const folders = new Set([...files].flatMap((path) => parents(path)))
  return ignored.filter((path) => files.has(path) || folders.has(path) || parents(path).some((p) => files.has(p)))
}

const parents = (path: string): string[] => {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

export type RestoreOptions = {
  discardUnsaved: boolean
  expectedTree: string | undefined
  // Appelé une fois le verrou pris et les lancements d'agents bloqués ; il lève si un tour est en cours.
  assertIdle?: () => void
}

// Remet le dossier de travail dans l'état du point. Les fichiers sont écrits depuis un index temporaire
// (`checkout-index`) : l'index réel, la branche et le stash ne bougent pas. Rien n'est écrit si des fichiers
// ignorés seraient écrasés.
// shortcut: les dossiers devenus vides restent en place, à nettoyer si cela gêne.
export async function restoreCheckpoint(
  worktree: string, sessionId: string, id: string, { discardUnsaved, expectedTree, assertIdle }: RestoreOptions,
): Promise<void> {
  const root = await gitRoot(worktree)
  await serialized(root, () => whileRestoring(worktree, async () => {
    assertIdle?.()
    const point = await pointNamed(root, sessionId, id)
    const [latest] = await listPoints(root, sessionId)
    const current = await snapshotTree(root)
    if (expectedTree !== current)
      throw new Error('La confirmation ne correspond plus à l’état du worktree. Confirmez à nouveau la restauration.')
    if (!discardUnsaved && latest && (await treeOf(root, latest.sha)) !== current)
      throw new Error('Des changements non sauvés seraient perdus : confirmez pour les écraser.')
    const conflicts = await ignoredConflicts(root, current, point.sha)
    if (conflicts.length > 0)
      throw new Error(`Restauration refusée : des fichiers ignorés seraient écrasés (${conflicts.slice(0, 5).join(', ')}).`)
    const added = await git(root, ['diff', '--name-only', '--no-renames', '-z', '--diff-filter=A', point.sha, current, '--'])
    await withTemporaryIndex(async (index) => {
      await gitWithIndex(root, index, ['read-tree', point.sha])
      await gitWithIndex(root, index, ['checkout-index', '-a', '-f'])
    })
    for (const path of added.split('\0').filter(Boolean)) await removeAdded(root, path)
  }))
}

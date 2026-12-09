import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { lstat, mkdir, mkdtemp, realpath, rmdir } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { Worktree } from '../../../shared/ipc'
import { githubCliEnv, NO_FSMONITOR, runGit } from './git-env'

const exec = promisify(execFile)
const ISSUE_LOOKUP_TIMEOUT_MS = 15_000
const WORKTREE_FALLBACK_DIR = '.workflow-ultimate-worktrees'

export async function issueBranch(repo: string, issue: number, source?: string): Promise<string> {
  const args = ['issue', 'view', String(issue), '--json', 'title', '-q', '.title']
  if (source) args.push(`--repo=github.com/${source}`)
  try {
    const command = exec('gh', args, { cwd: repo, env: githubCliEnv(), timeout: ISSUE_LOOKUP_TIMEOUT_MS })
    command.child.stdin?.end()
    const { stdout } = await command
    return branchForIssue(issue, stdout.trim())
  } catch (error) {
    throw new Error(`Ticket #${issue} introuvable avec gh : ${(error as Error).message}`, { cause: error })
  }
}

// Repli tant qu'aucun dossier de workspaces n'a été importé.
export const defaultWorkspaces = () => join(homedir(), 'workflow-ultimate', 'workspaces')

// Branche de base : celle de origin/HEAD si elle existe, sinon main, sinon master.
export async function defaultBranchRef(repo: string): Promise<string> {
  const remoteHead = await runGit(repo, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']).catch(
    () => '',
  )
  const candidates = [remoteHead, 'refs/heads/main', 'refs/heads/master'].filter(Boolean)
  for (const ref of candidates) {
    const exists = await runGit(repo, ['rev-parse', '--verify', '--quiet', ref]).then(
      () => true,
      () => false,
    )
    if (exists) return ref
  }
  throw new Error('Branche de base introuvable (ni origin/HEAD, ni main, ni master)')
}

export async function branchExists(repo: string, branch: string): Promise<boolean> {
  return runGit(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(
    () => true,
    () => false,
  )
}

export class DirtyWorktreeError extends Error {
  constructor(
    path: string,
    readonly files: number,
  ) {
    super(`${path} contient ${files} fichier(s) non commité(s) : confirmer pour les perdre`)
    this.name = 'DirtyWorktreeError'
  }
}

function slug(text: string): string {
  const full = text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  if (full.length <= 40) return full
  const cut = full.slice(0, 41).lastIndexOf('-') // couper entre deux mots quand c'est possible
  return cut > 0 ? full.slice(0, cut) : full.slice(0, 40)
}

function namedBranch(prefix: string, title: string): string {
  const suffix = slug(title)
  return suffix ? `${prefix}-${suffix}` : prefix
}

// Ticket GitHub → nom de branche, comme dans docs/ORCHESTRATION.md : feat/<n>-<titre court>.
export function branchForIssue(issue: number, title: string): string {
  return namedBranch(`feat/${issue}`, title)
}

export function branchForLocalTask(id: number, title: string): string {
  return namedBranch(`feat/task-${id}`, title)
}

type WorktreeRecord = Worktree & { head: string | null }

export async function listWorktreeRecords(repo: string): Promise<WorktreeRecord[]> {
  const out = await runGit(repo, ['worktree', 'list', '--porcelain', '-z'])
  const worktrees: WorktreeRecord[] = []
  for (const field of out.split('\0')) {
    if (field.startsWith('worktree ')) {
      worktrees.push({ path: field.slice('worktree '.length), branch: null, head: null, main: worktrees.length === 0 })
      continue
    }
    const worktree = worktrees.at(-1)
    if (!worktree) continue
    if (field.startsWith('branch refs/heads/')) worktree.branch = field.slice('branch refs/heads/'.length)
    if (field.startsWith('HEAD ')) worktree.head = field.slice('HEAD '.length)
  }
  return worktrees
}

export async function listWorktrees(repo: string): Promise<Worktree[]> {
  return (await listWorktreeRecords(repo)).map(({ path, branch, main }) => ({ path, branch, main }))
}

function ignoreMissing(error: NodeJS.ErrnoException): undefined {
  if (error.code !== 'ENOENT') throw error
}

// Remonter même si le dossier n'existe pas encore. Le chemin réel couvre aussi les alias,
// et .git peut être un dossier (checkout principal) ou un fichier (worktree lié).
async function insideCheckout(path: string): Promise<boolean> {
  let directory = path
  for (;;) {
    directory = (await realpath(directory).catch(ignoreMissing)) ?? directory
    if (await lstat(join(directory, '.git')).catch(ignoreMissing)) return true
    const parent = dirname(directory)
    if (parent === directory) return false
    directory = parent
  }
}

export async function createWorktree(
  repo: string,
  workspaces: string,
  opts: { branch: string; create?: boolean; base?: string },
): Promise<string> {
  try {
    await runGit(repo, ['check-ref-format', '--branch', opts.branch])
  } catch {
    throw new Error(`Nom de branche invalide : ${opts.branch}`)
  }
  const projectName = basename(repo)
  let parent = resolve(workspaces, projectName)
  if (await insideCheckout(parent)) {
    parent = resolve(workspaces, WORKTREE_FALLBACK_DIR, projectName)
    if (await insideCheckout(parent))
      throw new Error(
        `Le dossier des worktrees ${parent} se trouve dans un dépôt Git. Choisissez un autre dossier de workspaces, ` +
        'ou revenez au dossier par défaut : « Réimporter depuis Orca » (palette), puis « Revenir au dossier des workspaces par défaut ».',
      )
  }
  await mkdir(parent, { recursive: true })
  // Chemin réel du parent : git enregistre un chemin sans lien symbolique (HOME peut en être un),
  // ce qui permet à removeWorktree de refuser tout chemin redirigé.
  const realParent = await realpath(parent)
  const name = opts.branch.replaceAll('/', '-')
  let path = join(realParent, name)
  try {
    // Réserver le dossier avant git, qui accepterait un dossier vide déjà présent.
    await mkdir(path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'EEXIST' && code !== 'ENAMETOOLONG') throw error
    // Avec le suffixe de mkdtemp, 80 unités UTF-16 tiennent encore dans 255 octets UTF-8.
    path = await mkdtemp(join(realParent, `${name.slice(0, 80)}-`))
  }
  const create = opts.create ?? !(await branchExists(repo, opts.branch))
  const args = create
    ? [...NO_FSMONITOR, 'worktree', 'add', '-b', opts.branch, path, ...(opts.base ? [opts.base] : [])]
    : [...NO_FSMONITOR, 'worktree', 'add', path, opts.branch]
  try {
    await runGit(repo, args, 60_000)
  } catch (error) {
    await rmdir(path).catch(() => {}) // Ne retirer que la réservation si elle est encore vide.
    throw new Error(
      `Création du worktree impossible : ${(error as { stderr?: string }).stderr?.trim() || error}`,
      { cause: error },
    )
  }
  return path
}

// Git supprime aussi les fichiers ignorés, y compris ceux que le dépôt ne peut pas restaurer.
export async function dirtyFileCount(path: string): Promise<number> {
  const status = await runGit(path, [
    ...NO_FSMONITOR, 'status', '--porcelain', '-z', '--untracked-files=normal', '--ignored=matching',
  ])
  return status.split('\0').filter(Boolean).length
}

// Ne supprime qu'un worktree lié de ce dépôt (jamais le principal, jamais un dossier quelconque).
export async function removeWorktree(repo: string, path: string, opts: { force: boolean }): Promise<void> {
  const target = (await listWorktrees(repo)).find((w) => w.path === path)
  if (!target) throw new Error(`${path} n'est pas un worktree de ce projet`)
  if (target.main) throw new Error(`${path} est le worktree principal : il ne se supprime pas`)
  if (!opts.force) {
    const files = await dirtyFileCount(path)
    if (files > 0) throw new DirtyWorktreeError(path, files)
  }
  // Juste avant de supprimer : le chemin enregistré ne doit passer par aucun lien symbolique,
  // sinon la suppression viserait un autre dossier que le worktree.
  const real = await realpath(path).catch(() => path)
  if (real !== path) throw new Error(`${path} passe par un lien symbolique (${real}) : suppression refusée`)
  // `worktree remove` nettoie l'enregistrement de CE worktree ; pas de `prune` global, qui effacerait
  // aussi les worktrees temporairement absents (disque démonté…).
  await runGit(repo, [...NO_FSMONITOR, 'worktree', 'remove', ...(opts.force ? ['--force'] : []), path], 60_000)
}

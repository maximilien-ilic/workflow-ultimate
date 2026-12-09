import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ProjectBranch } from '../../../shared/ipc'
import { NO_FSMONITOR, runGit } from './git-env'
import { branchExists, createWorktree, removeWorktree } from './worktrees'

export type TemplateFile = { path: string; content: string }

const COMMIT_TIMEOUT_MS = 60_000
const MAX_BRANCH_SUFFIX = 50

export const exists = (path: string) => lstat(path).then(() => true, () => false)

export async function freeBranch(repo: string, name: string): Promise<string> {
  for (let n = 1; n <= MAX_BRANCH_SUFFIX; n++) {
    const candidate = n === 1 ? name : `${name}-${n}`
    if (!(await branchExists(repo, candidate))) return candidate
  }
  throw new Error(`Aucun nom de branche libre à partir de ${name}`)
}

// Crée les dossiers un par un, en refusant un lien symbolique ou un fichier sur le chemin : rien n'est créé
// en dehors du worktree, même quand un dossier de la base est un lien vers un dossier existant.
// Un chemin vide, absolu ou avec « .. » est refusé avant toute création. Ensuite, dès qu'un segment manque,
// tous les suivants manquent aussi : un lien ou un fichier ne peut se trouver qu'avant le premier dossier créé.
export async function ensureDirectory(root: string, directory: string): Promise<boolean> {
  if (!directory || directory.startsWith('/')) return false
  const segments = directory.split('/').filter((part) => part && part !== '.')
  if (segments.includes('..')) return false
  let current = root
  for (const segment of segments) {
    current = join(current, segment)
    const info = await lstat(current).catch(() => null)
    if (!info) await mkdir(current)
    else if (!info.isDirectory()) return false
  }
  return true
}

// Écrit sans jamais remplacer : un fichier présent, ou un dossier parent douteux, est ignoré.
export async function writeNew(root: string, file: TemplateFile): Promise<boolean> {
  if (!(await ensureDirectory(root, dirname(file.path)))) return false
  try {
    await writeFile(join(root, file.path), file.content, { flag: 'wx' })
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw error
  }
}

// Seule écriture de l'appli dans un projet : une branche neuve, dans son propre worktree, issue de la
// branche par défaut. Le dépôt principal de l'utilisateur n'est ni modifié ni changé de branche.
export async function writeOnBranch(
  repo: string,
  workspaces: string,
  options: { baseRevision: string; branch: string; message: string; files: TemplateFile[] },
): Promise<ProjectBranch> {
  const branch = await freeBranch(repo, options.branch)
  const worktreePath = await createWorktree(repo, workspaces, { branch, create: true, base: options.baseRevision })
  const root = await realpath(worktreePath)
  const written: string[] = []
  try {
    for (const file of options.files) if (await writeNew(root, file)) written.push(file.path)
    if (!written.length) throw new Error('Rien à ajouter : ces fichiers existent déjà sur la branche de base.')
    await runGit(root, [...NO_FSMONITOR, 'add', '--', ...written])
    await runGit(root, [...NO_FSMONITOR, 'commit', '-q', '-m', options.message], COMMIT_TIMEOUT_MS)
  } catch (error) {
    if (!written.length) {
      await removeWorktree(repo, worktreePath, { force: true }).catch(() => {})
      await runGit(repo, [...NO_FSMONITOR, 'branch', '-D', branch]).catch(() => {})
      throw error
    }
    const reason = (error as { stderr?: string }).stderr?.trim() || (error as Error).message
    throw new Error(`${reason} (fichiers laissés dans ${worktreePath})`, { cause: error })
  }
  return { worktreePath, branch, files: written }
}

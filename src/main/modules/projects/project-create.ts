import { lstat, mkdir, realpath, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { FolderInspection, Project } from '../../../shared/ipc'
import { NO_FSMONITOR, runGit } from './git-env'
import { writeNew } from './project-branch'
import { templateFiles } from './project-template'
import { addProject, repoInfo } from './registry'

export const INITIAL_BRANCH = 'main'
const MAX_NAME_LENGTH = 100
// Caractères interdits dans un nom de dossier : séparateurs, jokers et caractères de contrôle.
const FORBIDDEN_NAME = /[/\\:*?"<>|\p{Cc}]/u
const ignoreMissing = (error: unknown) => {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
  throw error
}

export function validateProjectName(raw: string): string {
  const name = raw.trim()
  const problem =
    !name ? 'il est vide'
    : name.length > MAX_NAME_LENGTH ? `il dépasse ${MAX_NAME_LENGTH} caractères`
    : FORBIDDEN_NAME.test(name) ? 'il contient un caractère interdit (/ \\ : * ? " < > |)'
    : name.startsWith('.') ? 'il ne doit pas commencer par un point'
    : name.endsWith('.') ? 'il ne doit pas finir par un point'
    : ''
  if (problem) throw new Error(`Nom de projet invalide : ${problem}.`)
  return name
}

async function requireDirectory(path: string): Promise<void> {
  const info = await stat(path).catch(ignoreMissing)
  if (!info) throw new Error(`Dossier introuvable : ${path}`)
  if (!info.isDirectory()) throw new Error(`${path} n'est pas un dossier.`)
}

// Le dépôt qui contient déjà ce chemin, même s'il n'existe pas encore. Le chemin réel couvre les alias ;
// .git peut être un dossier (checkout principal) ou un fichier (worktree lié).
async function enclosingRepo(path: string): Promise<string | null> {
  let directory = path
  for (;;) {
    directory = (await realpath(directory).catch(ignoreMissing)) ?? directory
    if (await lstat(join(directory, '.git')).catch(ignoreMissing)) return directory
    const parent = dirname(directory)
    if (parent === directory) return null
    directory = parent
  }
}

export async function inspectFolder(path: string): Promise<FolderInspection> {
  await requireDirectory(path)
  try {
    const bare = (await runGit(path, [...NO_FSMONITOR, 'rev-parse', '--is-bare-repository'])) === 'true'
    if (bare) return { kind: 'bare', repoRoot: null }
    return { kind: 'git', repoRoot: (await repoInfo(path)).root }
  } catch {
    return { kind: 'plain', repoRoot: await enclosingRepo(path) }
  }
}

const nestedMessage = (path: string, repoRoot: string) =>
  `${path} se trouve dans le dépôt parent ${repoRoot} : ajoutez ce dépôt ou confirmez la création d'un dépôt imbriqué.`

const initGit = (path: string) => runGit(path, [...NO_FSMONITOR, 'init', '-q', '-b', INITIAL_BRANCH])

// Rien n'est commité : git init seul, pour que l'utilisateur relise avant son premier commit.
export async function initProject(db: DatabaseSync, path: string, options: { allowNested: boolean }): Promise<Project> {
  const { kind, repoRoot } = await inspectFolder(path)
  if (kind === 'git') throw new Error(`${path} est déjà un dépôt Git.`)
  if (kind === 'bare') throw new Error(`${path} est un dépôt nu (sans dossier de travail) : il ne peut pas devenir un projet.`)
  if (repoRoot && !options.allowNested) throw new Error(nestedMessage(path, repoRoot))
  await initGit(path)
  return addProject(db, path)
}

type NewProject = { parent: string; name: string; template: boolean; allowNested: boolean }

// Le dossier est réservé par mkdir (sans recursive) : un dossier existant, même vide, n'est jamais réutilisé.
async function reserveFolder(parent: string, name: string): Promise<string> {
  const target = join(await realpath(parent), name)
  try {
    await mkdir(target)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST')
      throw new Error(`Le dossier ${target} existe déjà : choisissez un autre nom, ou ajoutez-le avec « Ajouter un dépôt… ».`, { cause: error })
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS')
      throw new Error(`Droits insuffisants pour créer ${target}.`, { cause: error })
    throw error
  }
  return target
}

async function prepareParent(parent: string, allowNested: boolean): Promise<void> {
  const info = await stat(parent).catch(ignoreMissing)
  if (info && !info.isDirectory()) throw new Error(`${parent} n'est pas un dossier.`)
  const repoRoot = await enclosingRepo(parent)
  if (repoRoot && !allowNested) throw new Error(nestedMessage(parent, repoRoot))
  await mkdir(parent, { recursive: true })
}

// Crée le dossier, git init sur main et, au choix, le gabarit minimal (#469) laissé non suivi : jamais de commit.
export async function createProject(db: DatabaseSync, { parent, name, template, allowNested }: NewProject): Promise<Project> {
  const projectName = validateProjectName(name)
  await prepareParent(parent, allowNested)
  const target = await reserveFolder(parent, projectName)
  try {
    await initGit(target)
    if (template) for (const file of templateFiles(projectName, null)) await writeNew(target, file)
  } catch (error) {
    // Le dossier vient d'être créé par cet appel : il ne contient que ce qu'on y a écrit.
    await rm(target, { recursive: true, force: true })
    throw error
  }
  return addProject(db, target)
}

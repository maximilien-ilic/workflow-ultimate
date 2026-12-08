import { lstat, mkdir, mkdtemp, realpath, rename, rm, rmdir, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { FolderInspection, Project } from '../../../shared/ipc'
import { NO_FSMONITOR, runGit } from './git-env'
import { writeNew } from './project-branch'
import { templateFiles } from './project-template'
import { addProject, repoInfo } from './registry'

export const INITIAL_BRANCH = 'main'
const MAX_NAME_LENGTH = 100
const STAGING_PREFIX = '.workflow-ultimate-project-'
// Caractères interdits dans un nom de dossier : séparateurs, jokers et caractères de contrôle.
const FORBIDDEN_NAME = /[/\\:*?"<>|\p{Cc}\p{Zl}\p{Zp}]/u
const ignoreMissing = (error: unknown) => {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
  throw error
}

// Les interdits sont cherchés avant trim() : trim retirerait un retour à la ligne ou une tabulation en bord de nom.
export function validateProjectName(raw: string): string {
  const name = raw.trim()
  const problem =
    FORBIDDEN_NAME.test(raw) ? 'il contient un caractère interdit ou de contrôle (/ \\ : * ? " < > |)'
    : !name ? 'il est vide'
    : name.length > MAX_NAME_LENGTH ? `il dépasse ${MAX_NAME_LENGTH} caractères`
    : name.startsWith('.') ? 'il ne doit pas commencer par un point'
    : name.endsWith('.') ? 'il ne doit pas finir par un point'
    : ''
  if (problem) throw new Error(`Nom de projet invalide : ${problem}.`)
  return name
}

// Le chemin choisi doit être le dossier réel : un lien symbolique ferait écrire ailleurs que prévu.
async function requireRealDirectory(path: string): Promise<void> {
  const info = await lstat(path).catch(ignoreMissing)
  if (!info) throw new Error(`Dossier introuvable : ${path}`)
  if (info.isSymbolicLink()) throw new Error(`${path} est un lien symbolique : choisissez le dossier réel.`)
  if (!info.isDirectory()) throw new Error(`${path} n'est pas un dossier.`)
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
    const { root, checkoutRoot } = await repoInfo(path)
    return { kind: (await realpath(path)) === checkoutRoot ? 'git' : 'inside', repoRoot: root }
  } catch {
    return { kind: 'plain', repoRoot: await enclosingRepo(path) }
  }
}

const nestedMessage = (path: string, repoRoot: string) =>
  `${path} se trouve dans le dépôt parent ${repoRoot} : ajoutez ce dépôt ou confirmez la création d'un dépôt imbriqué.`

const initGit = (path: string) => runGit(path, [...NO_FSMONITOR, 'init', '-q', '-b', INITIAL_BRANCH])

// Le dépôt est déjà écrit : si l'inscription échoue, l'erreur dit où reprendre au lieu de laisser une relance buter sur le dossier.
async function registerWritten(db: DatabaseSync, path: string): Promise<Project> {
  try {
    return await addProject(db, path)
  } catch (error) {
    throw new Error(
      `${(error as Error).message}\nGit est déjà initialisé dans ${path} : une fois le problème réglé, ajoutez ce dossier avec « Ajouter un dépôt… ».`,
      { cause: error },
    )
  }
}

// Rien n'est commité : git init seul, pour que l'utilisateur relise avant son premier commit.
// Chemin normalisé (sans « .. » ni barre finale, qui ferait suivre un lien à lstat) : même valeur du contrôle à l'écriture.
export async function initProject(db: DatabaseSync, chosen: string, options: { allowNested: boolean }): Promise<Project> {
  const path = resolve(chosen)
  await requireRealDirectory(path)
  const { kind, repoRoot } = await inspectFolder(path)
  if (kind === 'git') throw new Error(`${path} est déjà un dépôt Git.`)
  if (kind === 'bare') throw new Error(`${path} est un dépôt nu (sans dossier de travail) : il ne peut pas devenir un projet.`)
  // Même une entrée .git que Git ne reconnaît pas : git init n'y touche jamais.
  if (await lstat(join(path, '.git')).catch(ignoreMissing)) throw new Error(`${path} contient déjà une entrée .git : réparez-la ou retirez-la d'abord.`)
  if (repoRoot && !options.allowNested) throw new Error(nestedMessage(path, repoRoot))
  await initGit(path)
  return registerWritten(db, path)
}

// Choix de l'utilisateur (sélecteur, glisser-déposer) : un sous-dossier d'un dépôt n'ajoute pas le dépôt en silence.
export async function addChosenFolder(db: DatabaseSync, path: string): Promise<Project> {
  const { kind, repoRoot } = await inspectFolder(path)
  if (kind === 'inside' && repoRoot) throw new Error(nestedMessage(path, repoRoot))
  return addProject(db, path)
}

type NewProject = { parent: string; name: string; template: boolean; allowNested: boolean }

const folderExists = (target: string, cause?: unknown) =>
  new Error(`Le dossier ${target} existe déjà : choisissez un autre nom, ou ajoutez-le avec « Ajouter un dépôt… ».`, { cause })

function folderCreationError(target: string, error: unknown): unknown {
  const code = (error as NodeJS.ErrnoException).code
  if (code === 'EEXIST') return folderExists(target, error)
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS')
    return new Error(`Droits insuffisants pour créer ${target}.`, { cause: error })
  return error
}

async function publishProject(staged: string, target: string): Promise<void> {
  // mkdir refuse même un dossier vide créé entre-temps. rename refuse un dossier devenu non vide.
  await mkdir(target).catch((error: unknown) => { throw folderCreationError(target, error) })
  try {
    await rename(staged, target)
  } catch (error) {
    // rmdir ne retire que notre réservation vide : un dossier rempli entre-temps reste en place.
    const released = await rmdir(target).then(() => true, () => false)
    const message = released ? (error as Error).message : `${(error as Error).message}\nLe dossier ${target} a été laissé en place.`
    throw new Error(message, { cause: error })
  }
}

async function prepareParent(parent: string, allowNested: boolean): Promise<void> {
  const info = await lstat(parent).catch(ignoreMissing)
  if (info) await requireRealDirectory(parent)
  const repoRoot = await enclosingRepo(parent)
  if (repoRoot && !allowNested) throw new Error(nestedMessage(parent, repoRoot))
  await mkdir(parent, { recursive: true })
}

// Crée le dossier, git init sur main et, au choix, le gabarit minimal (#469) laissé non suivi : jamais de commit.
export async function createProject(db: DatabaseSync, { parent: chosen, name, template, allowNested }: NewProject): Promise<Project> {
  const projectName = validateProjectName(name)
  const parent = resolve(chosen)
  await prepareParent(parent, allowNested)
  const realParent = await realpath(parent)
  const target = join(realParent, projectName)
  const existing = await lstat(target).catch(ignoreMissing)
    .catch((error: unknown) => { throw folderCreationError(target, error) })
  if (existing) throw folderExists(target)

  // mkdtemp isole les écritures de Git et du gabarit sur le même système de fichiers que la destination.
  const staging = await mkdtemp(join(realParent, STAGING_PREFIX))
    .catch((error: unknown) => { throw folderCreationError(target, error) })
  const stagedProject = join(staging, projectName)
  try {
    await mkdir(stagedProject)
    await initGit(stagedProject)
    if (template) for (const file of templateFiles(projectName, null)) await writeNew(stagedProject, file)
    await publishProject(stagedProject, target)
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => {
      const reason = (error as { stderr?: string }).stderr?.trim() || (error as Error).message
      throw new Error(`${reason}\nLe dossier temporaire ${staging} n’a pas pu être retiré.`, { cause: error })
    })
    throw error
  }
  await rmdir(staging).catch((error: unknown) => console.warn(`Impossible de retirer le dossier temporaire ${staging} :`, error))
  return registerWritten(db, target)
}

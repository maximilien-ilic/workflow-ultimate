import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, mkdir, open, readdir, unlink, writeFile, type FileHandle } from 'node:fs/promises'
import { isAbsolute, join, normalize } from 'node:path'

// Dossier d'une tâche dans son worktree : specs/NNN-slug/{spec,plan,progress}.md, commité avec la PR.
const SPECS_DIR = 'specs'
const FOLDER_NAME = /^(\d+)-(.+)$/
const NUMBER_WIDTH = 3
const MAX_SLUG_LENGTH = 60
export const MAX_PROGRESS_LINE = 120
const MAX_PROGRESS_BYTES = 1024
const MAX_SPEC_CHARS = 20_000
const NUMBER_RESERVATIONS = 'wu-task-numbers'
const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK

type TaskText = { title: string; body: string; issueUrl?: string | null }

export function taskFolderSlug(branch: string): string {
  const slug = branch
    .replace(/^[^/]+\//, '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-$/, '')
  return slug || 'tache'
}

const planTemplate = '# Plan\n\nÀ remplir avant de coder : étapes, fichiers touchés, tests à écrire en premier.\n'
const progressTemplate = 'À faire : pas encore commencé\n\n## Journal\n'

// shortcut: /proc/self/fd ancre les descendants sous Linux ; prévoir un équivalent pour un autre système.
const directoryPath = (dir: FileHandle) => `/proc/self/fd/${dir.fd}`

async function openDirectory(path: string): Promise<FileHandle> {
  if (!isAbsolute(path) || path !== normalize(path)) throw new Error('Dossier de tâche invalide.')
  let dir = await open('/', directoryFlags)
  try {
    for (const component of path.split('/').filter(Boolean)) {
      const child = await open(join(directoryPath(dir), component), directoryFlags)
      const parent = dir
      dir = child
      await parent.close()
    }
    return dir
  } catch (error) {
    await dir.close()
    throw error
  }
}

const alreadyExists = (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EEXIST') throw error
}

async function folderNames(specs: FileHandle): Promise<string[]> {
  const entries = await readdir(directoryPath(specs), { withFileTypes: true })
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
}

function findFolder(names: string[], slug: string): string | undefined {
  return names.find((name) => FOLDER_NAME.exec(name)?.[2] === slug)
}

async function usedNumbers(root: string): Promise<number[]> {
  await using worktree = await openDirectory(root).catch(() => undefined)
  if (!worktree) return []
  await using specs = await open(join(directoryPath(worktree), SPECS_DIR), directoryFlags).catch(() => undefined)
  if (!specs) return []
  return (await folderNames(specs)).map((name) => Number(FOLDER_NAME.exec(name)?.[1]))
}

async function reserveNumber(gitDir: string, roots: string[]): Promise<number> {
  await using git = await openDirectory(gitDir)
  const path = join(directoryPath(git), NUMBER_RESERVATIONS)
  await mkdir(path).catch(alreadyExists)
  await using reservations = await open(path, directoryFlags)
  const directory = directoryPath(reservations)
  const saved = (await readdir(directory)).filter((name) => /^\d+$/.test(name)).map(Number)
  const existing = (await Promise.all(roots.map(usedNumbers))).flat()
  const highest = [...saved, ...existing].filter(Number.isSafeInteger).reduce((max, number) => Math.max(max, number), 0)
  // Les réservations locales survivent au retrait du worktree ; wx arbitre deux envois concurrents.
  for (let number = highest + 1; Number.isSafeInteger(number); number++) {
    try {
      await writeFile(join(directory, String(number)), '', { flag: 'wx' })
      return number
    } catch (error) {
      alreadyExists(error as NodeJS.ErrnoException)
    }
  }
  throw new Error('Numérotation des dossiers de tâche épuisée.')
}

async function writeMissing(dir: FileHandle, name: string, content: string): Promise<void> {
  const target = join(directoryPath(dir), name)
  const info = await lstat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (info) {
    if (!info.isFile()) throw new Error(`${name} n’est pas un fichier régulier.`)
    return
  }
  // Publie un fichier complet sans écraser un fichier créé entre-temps.
  const temp = join(directoryPath(dir), `.${randomUUID()}.tmp`)
  await using file = await open(temp, 'wx', 0o600)
  try {
    await file.writeFile(content)
    await link(temp, target).catch(alreadyExists)
  } finally {
    await unlink(temp)
  }
}

// Reprend une préparation interrompue en ajoutant seulement les fichiers manquants.
export async function ensureTaskFolder(
  worktree: string, branch: string, task: TaskText, gitDir: string, roots: string[] = [worktree],
): Promise<string> {
  await using root = await openDirectory(worktree)
  const specsPath = join(directoryPath(root), SPECS_DIR)
  await mkdir(specsPath).catch(alreadyExists)
  await using specs = await open(specsPath, directoryFlags).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOTDIR' || error.code === 'ELOOP')
      throw new Error('specs est un lien symbolique ou un fichier : dossier de tâche refusé.')
    throw error
  })
  const slug = taskFolderSlug(branch)
  let name = findFolder(await folderNames(specs), slug)
  if (!name) {
    const number = String(await reserveNumber(gitDir, roots)).padStart(NUMBER_WIDTH, '0')
    name = `${number}-${slug}`
    await mkdir(join(directoryPath(specs), name))
  }
  await using folder = await open(join(directoryPath(specs), name), directoryFlags)
  const spec = `# ${task.title}\n\n${[task.issueUrl, task.body].filter(Boolean).join('\n\n')}\n`.replace(/\n\n\n$/, '\n')
  await writeMissing(folder, 'spec.md', spec)
  await writeMissing(folder, 'plan.md', planTemplate)
  await writeMissing(folder, 'progress.md', progressTemplate)
  return `${SPECS_DIR}/${name}`
}

async function readFolderFile(worktree: string, branch: string, name: string, maxBytes: number) {
  await using root = await openDirectory(worktree).catch(() => undefined)
  if (!root) return null
  await using specs = await open(join(directoryPath(root), SPECS_DIR), directoryFlags).catch(() => undefined)
  if (!specs) return null
  const folderName = findFolder(await folderNames(specs), taskFolderSlug(branch))
  if (!folderName) return null
  await using folder = await open(join(directoryPath(specs), folderName), directoryFlags).catch(() => undefined)
  if (!folder) return null
  await using file = await open(join(directoryPath(folder), name), readFlags).catch(() => undefined)
  if (!file || !(await file.stat()).isFile()) return null
  const { buffer, bytesRead } = await file.read(Buffer.alloc(maxBytes), 0, maxBytes, 0)
  return { path: `${SPECS_DIR}/${folderName}/${name}`, text: buffer.toString('utf8', 0, bytesRead) }
}

export async function readProgressLine(worktree: string, branch: string): Promise<string | null> {
  const file = await readFolderFile(worktree, branch, 'progress.md', MAX_PROGRESS_BYTES)
  // eslint-disable-next-line no-control-regex -- les caractères de contrôle d'un fichier d'agent ne doivent pas atteindre l'interface
  const line = file?.text.split(/\r?\n/, 1)[0]?.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_PROGRESS_LINE)
  return line || null
}

export async function readTaskSpec(worktree: string, branch: string) {
  const spec = await readFolderFile(worktree, branch, 'spec.md', MAX_SPEC_CHARS * 4)
  return spec && { path: spec.path, text: spec.text.slice(0, MAX_SPEC_CHARS) }
}

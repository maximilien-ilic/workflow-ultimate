import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// Dossier d'une tâche dans son worktree : specs/NNN-slug/{spec,plan,progress}.md, commité avec la PR.
const SPECS_DIR = 'specs'
const FOLDER_NAME = /^(\d+)-(.+)$/
const NUMBER_WIDTH = 3
const MAX_SLUG_LENGTH = 60
export const MAX_PROGRESS_LINE = 120
const MAX_PROGRESS_BYTES = 1024
const MAX_SPEC_CHARS = 20_000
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

// Ni specs ni le dossier de la tâche ne sont suivis s'ils sont des liens symboliques (lstat, jamais stat).
async function specNames(root: string): Promise<string[]> {
  const specs = join(root, SPECS_DIR)
  const info = await lstat(specs).catch(() => null)
  if (!info?.isDirectory()) return []
  const entries = await readdir(specs, { withFileTypes: true })
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
}

async function findFolder(worktree: string, branch: string): Promise<string | null> {
  const slug = taskFolderSlug(branch)
  const name = (await specNames(worktree)).find((candidate) => FOLDER_NAME.exec(candidate)?.[2] === slug)
  return name ? `${SPECS_DIR}/${name}` : null
}

// shortcut: le numéro suit les worktrees connus au moment de l'envoi ; deux envois simultanés peuvent partager
// un numéro (les slugs diffèrent, rien n'est écrasé), à revoir si les numéros doivent rester uniques.
async function nextNumber(roots: string[]): Promise<number> {
  const names = (await Promise.all(roots.map(specNames))).flat()
  const numbers = names.map((name) => Number(FOLDER_NAME.exec(name)?.[1] ?? 0))
  return Math.max(0, ...numbers) + 1
}

// Crée le dossier de la tâche (ou retrouve celui de la branche) et renvoie son chemin relatif au worktree.
export async function ensureTaskFolder(
  worktree: string, branch: string, task: TaskText, roots: string[] = [worktree],
): Promise<string> {
  const existing = await findFolder(worktree, branch)
  if (existing) return existing
  const specs = join(worktree, SPECS_DIR)
  await mkdir(specs).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error
  })
  if (!(await lstat(specs)).isDirectory()) throw new Error('specs est un lien symbolique ou un fichier : dossier de tâche refusé.')
  const number = String(await nextNumber(roots)).padStart(NUMBER_WIDTH, '0')
  const relative = `${SPECS_DIR}/${number}-${taskFolderSlug(branch)}`
  const folder = join(worktree, relative)
  await mkdir(folder)
  const spec = `# ${task.title}\n\n${[task.issueUrl, task.body].filter(Boolean).join('\n\n')}\n`.replace(/\n\n\n$/, '\n')
  // 'wx' : jamais d'écrasement, jamais de suivi d'un lien symbolique.
  const files = { 'spec.md': spec, 'plan.md': planTemplate, 'progress.md': progressTemplate }
  for (const [name, content] of Object.entries(files)) await writeFile(join(folder, name), content, { flag: 'wx' })
  return relative
}

// Lecture bornée d'un fichier du dossier de la tâche ; null s'il manque, est un lien ou n'est pas un fichier.
async function readFolderFile(worktree: string, branch: string, name: string, maxBytes: number): Promise<string | null> {
  const folder = await findFolder(worktree, branch)
  if (!folder) return null
  const file = await open(join(worktree, folder, name), readFlags).catch(() => null)
  if (!file) return null
  try {
    if (!(await file.stat()).isFile()) return null
    const { buffer, bytesRead } = await file.read(Buffer.alloc(maxBytes), 0, maxBytes, 0)
    return buffer.toString('utf8', 0, bytesRead)
  } finally {
    await file.close()
  }
}

export async function readProgressLine(worktree: string, branch: string): Promise<string | null> {
  const text = await readFolderFile(worktree, branch, 'progress.md', MAX_PROGRESS_BYTES)
  // eslint-disable-next-line no-control-regex -- les caractères de contrôle d'un fichier d'agent ne doivent pas atteindre l'interface
  const line = text?.split(/\r?\n/, 1)[0]?.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_PROGRESS_LINE)
  return line || null
}

export const readTaskSpec = (worktree: string, branch: string): Promise<string | null> =>
  readFolderFile(worktree, branch, 'spec.md', MAX_SPEC_CHARS * 4).then((text) => text?.slice(0, MAX_SPEC_CHARS) ?? null)

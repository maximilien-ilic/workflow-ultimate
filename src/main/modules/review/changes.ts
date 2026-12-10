import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, readlink, type FileHandle } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { gitEnv, NO_FSMONITOR, runGit } from '../projects/git-env'
import { defaultBranchRef } from '../projects/worktrees'

const exec = promisify(execFile)

export type FileStatus = 'added' | 'modified' | 'deleted' | 'renamed'
export type ChangedFile = { status: FileStatus; path: string; oldPath?: string }

const statuses: Record<string, FileStatus> = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  T: 'modified',
}

// Sortie de `git diff --name-status -z -M` : statut puis chemin(s), séparés par NUL.
export function parseNameStatus(raw: string): ChangedFile[] {
  const fields = raw.split('\0')
  const files: ChangedFile[] = []
  for (let i = 0; i < fields.length - 1;) {
    const code = fields[i++] ?? ''
    const status = statuses[code[0] ?? '']
    if (code[0] === 'R' || code[0] === 'C') {
      const oldPath = fields[i++] ?? ''
      const path = fields[i++] ?? ''
      files.push(code[0] === 'R' ? { status: 'renamed', path, oldPath } : { status: 'added', path })
    } else if (status) files.push({ status, path: fields[i++] ?? '' })
    else i++ // statut inconnu (U, X…) : chemin ignoré
  }
  return files
}

async function diffFiles(repo: string, base: string): Promise<ChangedFile[]> {
  return parseNameStatus(await runGit(repo, [...NO_FSMONITOR, 'diff', '--name-status', '-z', '-M', base, '--']))
}

// Les fichiers absents du diff de branche peuvent encore contenir un changement local par rapport à HEAD.
export async function changedFiles(repo: string) {
  const [baseRef, head] = await Promise.all([defaultBranchRef(repo), runGit(repo, ['rev-parse', 'HEAD'])])
  const mergeBase = await runGit(repo, ['merge-base', head, baseRef])
  const base = baseRef.replace(/^refs\/(heads|remotes)\//, '')
  const [tracked, working, untrackedRaw] = await Promise.all([
    diffFiles(repo, mergeBase),
    head === mergeBase ? Promise.resolve([]) : diffFiles(repo, head),
    runGit(repo, [...NO_FSMONITOR, 'ls-files', '--others', '--exclude-standard', '-z']),
  ])
  const byPath = new Map(tracked.map((file) => [file.path, file]))
  const headFiles: string[] = []
  for (const file of working) {
    if (byPath.has(file.path)) continue
    byPath.set(file.path, file)
    headFiles.push(file.path)
  }
  const untracked = untrackedRaw.split('\0').filter(Boolean)
  for (const path of untracked) {
    const trackedFile = byPath.get(path)
    if (!trackedFile || trackedFile.status === 'deleted') {
      byPath.set(path, { status: trackedFile ? 'modified' : 'added', path })
    }
  }
  const files = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path))
  return { base, mergeBase, files, head, headFiles }
}

export const MAX_FILE_MIB = 2
const MAX_BYTES = MAX_FILE_MIB * 1024 * 1024

export function insideWorktree(repo: string, path: string): string {
  const full = resolve(repo, path)
  const rel = relative(repo, full)
  if (!rel || isAbsolute(path) || rel === '..' || rel.startsWith(`..${sep}`) || rel.split(sep).includes('.git'))
    throw new Error(`${path} : chemin hors du worktree`)
  return rel
}

const looksBinary = (b: Buffer) => b.subarray(0, 8000).includes(0)

const NO_DIFF = { binary: true, before: '', after: '' } as const
const GIT_SHOW_TIMEOUT_MS = 10_000
// Marqueur « trop gros » : un tampon dépassant la limite évite de charger la version entière.
const TOO_LARGE = Buffer.alloc(MAX_BYTES + 1)

const subprojectCommit = (sha: string) => Buffer.from(`Subproject commit ${sha}\n`)

// Version au point de départ de la branche ; TOO_LARGE si elle dépasse la limite.
async function readBefore(repo: string, mergeBase: string, path: string): Promise<Buffer> {
  const entry = await runGit(repo, ['--literal-pathspecs', 'ls-tree', '-l', '-z', mergeBase, '--', path])
  const gitlink = /^160000 commit ([a-f0-9]+) +-\t/.exec(entry)?.[1]
  if (gitlink) return subprojectCommit(gitlink)
  // La taille Git suffit pour écarter un blob volumineux sans l’extraire.
  const size = /^\d{6} blob [a-f0-9]+ +(\d+)\t/.exec(entry)?.[1]
  if (size !== undefined && Number(size) > MAX_BYTES) return TOO_LARGE
  try {
    const { stdout } = await exec('git', ['-C', repo, 'show', `${mergeBase}:${path}`], {
      encoding: 'buffer',
      env: gitEnv(),
      timeout: GIT_SHOW_TIMEOUT_MS,
      maxBuffer: MAX_BYTES + 1,
    })
    return stdout
  } catch (error) {
    if ((error as { code?: string }).code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw error
    return TOO_LARGE
  }
}

async function readSubmodule(repo: string, path: string): Promise<Buffer | null> {
  const entry = await runGit(repo, [...NO_FSMONITOR, '--literal-pathspecs', 'ls-files', '--stage', '-z', '--', path])
  const indexed = /^160000 ([a-f0-9]+) 0\t/.exec(entry)?.[1]
  if (!indexed) return null

  // Git compare le commit extrait au gitlink indexé, même si le contenu du sous-module est sale.
  const diff = await runGit(repo, [
    ...NO_FSMONITOR, '--literal-pathspecs', 'diff', '--submodule=short', '--ignore-submodules=dirty',
    '--no-ext-diff', '--no-textconv', '--no-color', '--output-indicator-new=+', '--', path,
  ])
  const checkedOut = /^\+Subproject commit ([a-f0-9]+)$/m.exec(diff)?.[1]
  return subprojectCommit(checkedOut ?? indexed)
}

export async function withWorktreeEntry<T>(repo: string, path: string, read: (fullPath: string) => Promise<T>): Promise<T> {
  const parts = path.split(sep)
  const name = parts.pop()
  const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
  let parent = await open(repo, directoryFlags)
  try {
    // Sous Linux, /proc/self/fd ancre chaque ouverture dans un dossier déjà ouvert.
    // Un renommage ou un symlink substitué pendant le parcours ne redirige pas la lecture.
    for (const part of parts) {
      const next = await open(`/proc/self/fd/${parent.fd}/${part}`, directoryFlags).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOTDIR' || error.code === 'ELOOP')
          throw new Error(`${path} : chemin hors du worktree`, { cause: error })
        throw error
      })
      const previous = parent
      parent = next
      await previous.close()
    }
    return await read(`/proc/self/fd/${parent.fd}/${name}`)
  } finally {
    await parent.close()
  }
}

// Lit au plus maxBytes + 1 octets : un résultat plus long que maxBytes signale un fichier trop gros, même
// s'il a grossi depuis son stat. Lecture positionnée : la position du descripteur ne bouge pas.
export async function readCapped(file: FileHandle, maxBytes: number): Promise<Buffer> {
  const buffer = Buffer.alloc(maxBytes + 1)
  let offset = 0
  while (offset < buffer.length) {
    const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset)
    if (bytesRead === 0) break
    offset += bytesRead
  }
  return buffer.subarray(0, offset)
}

// Version du dossier de travail. Un lien symbolique est versionné comme sa cible : on montre la cible,
// sans jamais la suivre (elle pourrait pointer hors du worktree).
export function readAfter(repo: string, path: string, maxBytes = MAX_BYTES): Promise<Buffer | null> {
  return withWorktreeEntry(repo, path, async (fullPath) => {
    const info = await lstat(fullPath)
    if (info.isSymbolicLink()) return Buffer.from(await readlink(fullPath))
    if (info.isDirectory()) return await readSubmodule(repo, path)
    if (!info.isFile()) return null
    if (info.size > maxBytes) return Buffer.alloc(maxBytes + 1)

    const file = await open(fullPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      if (!(await file.stat()).isFile()) return null
      return await readCapped(file, maxBytes)
    } finally {
      await file.close()
    }
  })
}

export async function worktreeFileFingerprint(repo: string, path: string) {
  return withWorktreeEntry(repo, path, async (fullPath) => {
    const info = await lstat(fullPath)
    if (info.isSymbolicLink()) return ['lien', await readlink(fullPath)]
    if (info.isDirectory()) {
      const content = await readSubmodule(repo, path) ?? TOO_LARGE
      return ['dossier', createHash('sha256').update(content).digest('hex')]
    }
    if (!info.isFile()) return ['autre', info.mode]

    const file = await open(fullPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const current = await file.stat()
      if (!current.isFile()) throw new Error('Le type du fichier a changé.')
      const hash = createHash('sha256')
      for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk)
      return ['fichier', current.mode, hash.digest('hex')]
    } finally {
      await file.close()
    }
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || (error.cause as NodeJS.ErrnoException | undefined)?.code === 'ENOTDIR')
      return ['absent']
    throw error
  })
}

export async function fileVersions(
  repo: string,
  mergeBase: string,
  file: ChangedFile,
): Promise<
  | { binary: true; before: string; after: string; omissionReason: string }
  | { binary: false; before: string; after: string }
> {
  const afterPath = insideWorktree(repo, file.path)
  const beforePath = file.oldPath ?? file.path
  insideWorktree(repo, beforePath) // refuse aussi un ancien chemin qui sortirait du worktree
  const before = file.status === 'added' ? Buffer.alloc(0) : await readBefore(repo, mergeBase, beforePath)
  const after = file.status === 'deleted' ? Buffer.alloc(0) : await readAfter(repo, afterPath)
  if (!after) return { ...NO_DIFF, omissionReason: 'Type de fichier non pris en charge' }
  if (before.length > MAX_BYTES || after.length > MAX_BYTES)
    return { ...NO_DIFF, omissionReason: `Fichier de plus de ${MAX_FILE_MIB} Mio` }
  if (looksBinary(before) || looksBinary(after)) return { ...NO_DIFF, omissionReason: 'Fichier binaire' }
  return { binary: false, before: before.toString('utf8'), after: after.toString('utf8') }
}

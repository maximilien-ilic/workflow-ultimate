import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { NO_FSMONITOR, runGit } from './git-env'
import { defaultBranchRef } from './worktrees'

// Un fichier de configuration plus gros n'est pas lu : on ne charge jamais un fichier démesuré en mémoire.
export const MAX_READ_BYTES = 1024 * 1024
const REGULAR_FILE_MODES = new Set(['100644', '100755'])

export type Reader = (path: string) => Promise<string | null>

const gitAt = (repo: string, args: string[]) => runGit(repo, [...NO_FSMONITOR, ...args])

export async function resolveBaseRevision(repo: string): Promise<string> {
  const ref = await defaultBranchRef(repo)
  return gitAt(repo, ['rev-parse', '--verify', `${ref}^{commit}`])
}

// Lit un fichier tel qu'il est dans une révision, sans toucher au dossier de travail (liens, tubes nommés).
// Seul un fichier régulier d'au plus MAX_READ_BYTES est lu ; tout le reste renvoie null.
export function refReader(repo: string, ref: string): Reader {
  return async (path) => {
    try {
      const [mode = '', , sha = ''] = (await gitAt(repo, ['ls-tree', ref, '--', path])).split(/[ \t]/)
      if (!REGULAR_FILE_MODES.has(mode)) return null
      if (!(Number(await gitAt(repo, ['cat-file', '-s', sha])) <= MAX_READ_BYTES)) return null
      return await gitAt(repo, ['cat-file', 'blob', sha])
    } catch {
      return null
    }
  }
}

export async function existsAtRef(repo: string, ref: string, path: string): Promise<boolean> {
  return (await gitAt(repo, ['ls-tree', '--name-only', ref, '--', path]).catch(() => '')) !== ''
}

export type FileContents = { text: string } | 'absent' | 'unreadable'

// Lit un fichier du dossier de travail seulement s'il est régulier, d'au plus MAX_READ_BYTES, et s'il
// se trouve dans `root` : un lien symbolique ou un tube nommé n'est jamais ouvert en lecture bloquante.
export async function readRegular(root: string, path: string): Promise<FileContents> {
  const full = join(root, path)
  try {
    const [realRoot, parent] = await Promise.all([realpath(root), realpath(dirname(full))])
    if (parent !== realRoot && !parent.startsWith(realRoot + sep)) return 'unreadable'
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR'
      ? 'absent' : 'unreadable'
  }
  if (!(await lstat(full).catch(() => null))) return 'absent'
  const handle = await open(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null)
  if (!handle) return 'unreadable'
  try {
    const info = await handle.stat()
    return info.isFile() && info.size <= MAX_READ_BYTES ? { text: await handle.readFile('utf8') } : 'unreadable'
  } catch {
    return 'unreadable'
  } finally {
    await handle.close()
  }
}

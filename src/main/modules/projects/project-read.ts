import { constants } from 'node:fs'
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises'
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
type OpenFile = { handle: FileHandle } | 'absent' | 'unreadable'

// Ouvre un fichier du dossier de travail seulement s'il est dans `root`, sans lien symbolique (O_NOFOLLOW) et sans
// bloquer sur un tube nommé ; l'appelant contrôle ensuite le descripteur ouvert et le ferme.
async function openRegular(root: string, path: string, flags: number): Promise<OpenFile> {
  const full = join(root, path)
  try {
    const [realRoot, parent] = await Promise.all([realpath(root), realpath(dirname(full))])
    if (parent !== realRoot && !parent.startsWith(realRoot + sep)) return 'unreadable'
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR'
      ? 'absent' : 'unreadable'
  }
  if (!(await lstat(full).catch(() => null))) return 'absent'
  const handle = await open(full, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null)
  return handle ? { handle } : 'unreadable'
}

// Octets bruts d'un fichier régulier d'au plus MAX_READ_BYTES, lu par le descripteur déjà contrôlé.
export async function readRegularBytes(root: string, path: string): Promise<{ bytes: Buffer } | 'absent' | 'unreadable'> {
  const opened = await openRegular(root, path, constants.O_RDONLY)
  if (typeof opened === 'string') return opened
  try {
    const info = await opened.handle.stat()
    return info.isFile() && info.size <= MAX_READ_BYTES ? { bytes: await opened.handle.readFile() } : 'unreadable'
  } catch {
    return 'unreadable'
  } finally {
    await opened.handle.close()
  }
}

// Lit un fichier du dossier de travail seulement s'il est régulier, d'au plus MAX_READ_BYTES, et s'il
// se trouve dans `root` : un lien symbolique ou un tube nommé n'est jamais ouvert en lecture bloquante.
export async function readRegular(root: string, path: string): Promise<FileContents> {
  const file = await readRegularBytes(root, path)
  return typeof file === 'string' ? file : { text: file.bytes.toString('utf8') }
}

// Remplace le contenu d'un fichier régulier existant : même ouverture sans lien, type contrôlé avant de tronquer.
export async function rewriteRegular(root: string, path: string, text: string): Promise<boolean> {
  const opened = await openRegular(root, path, constants.O_WRONLY)
  if (typeof opened === 'string') return false
  try {
    if (!(await opened.handle.stat()).isFile()) return false
    await opened.handle.truncate(0)
    await opened.handle.writeFile(text)
    return true
  } catch {
    return false
  } finally {
    await opened.handle.close()
  }
}

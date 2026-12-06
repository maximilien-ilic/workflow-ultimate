import { constants } from 'node:fs'
import { chmod, lstat, open, realpath, rename, unlink, writeFile, type FileHandle } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join, sep } from 'node:path'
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

// Lit au plus MAX_READ_BYTES octets : un fichier qui grossit après le contrôle de taille n'est jamais lu en entier.
async function readBounded(handle: FileHandle): Promise<Buffer | null> {
  const buffer = Buffer.alloc(MAX_READ_BYTES + 1)
  let length = 0
  while (length < buffer.length) {
    const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length)
    if (bytesRead === 0) break
    length += bytesRead
  }
  return length > MAX_READ_BYTES ? null : buffer.subarray(0, length)
}

type Identity = { dev: number; ino: number }
type Read = { bytes: Buffer; identity: Identity }

async function readOpened(handle: FileHandle, exclusive: boolean): Promise<Read | 'unreadable'> {
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > MAX_READ_BYTES || (exclusive && info.nlink > 1)) return 'unreadable'
    const bytes = await readBounded(handle)
    return bytes ? { bytes, identity: { dev: info.dev, ino: info.ino } } : 'unreadable'
  } catch {
    return 'unreadable'
  } finally {
    await handle.close()
  }
}

// Octets bruts et identité (dev, ino) d'un fichier régulier d'au plus MAX_READ_BYTES, lu par le descripteur contrôlé.
// Un inode partagé par un lien physique est refusé : le fichier pourrait vivre aussi hors de `root`.
export async function readRegularBytes(root: string, path: string): Promise<Read | 'absent' | 'unreadable'> {
  const opened = await openRegular(root, path, constants.O_RDONLY)
  return typeof opened === 'string' ? opened : readOpened(opened.handle, true)
}

// Lit un fichier du dossier de travail seulement s'il est régulier, d'au plus MAX_READ_BYTES, et s'il
// se trouve dans `root` : un lien symbolique ou un tube nommé n'est jamais ouvert en lecture bloquante.
export async function readRegular(root: string, path: string): Promise<FileContents> {
  const opened = await openRegular(root, path, constants.O_RDONLY)
  if (typeof opened === 'string') return opened
  const read = await readOpened(opened.handle, false)
  return read === 'unreadable' ? read : { text: read.bytes.toString('utf8') }
}

const sameFile = (info: { dev: number; ino: number; nlink: number; isFile: () => boolean }, identity: Identity) =>
  info.isFile() && info.nlink === 1 && info.dev === identity.dev && info.ino === identity.ino

// Remplace un fichier lu plus tôt, sans jamais modifier son inode : le nouveau contenu va dans un fichier temporaire
// du même dossier (même mode), renommé par-dessus. Le chemin doit toujours désigner le fichier lu (dev, ino) et
// n'avoir qu'un lien, vérifiés juste avant le renommage. Sinon rien n'est écrit et la fonction rend false.
// shortcut: Node n'a pas de renommage relatif à un descripteur de dossier ; une course entre cette dernière
// vérification et le renommage reste possible. À revoir si le worktree peut être modifié par un autre processus.
export async function rewriteRegular(root: string, path: string, text: string, identity: Identity): Promise<boolean> {
  const full = join(root, path)
  const temporary = join(dirname(full), `.${basename(path)}.wu-${randomUUID()}`)
  try {
    const [realRoot, parent] = await Promise.all([realpath(root), realpath(dirname(full))])
    if (parent !== realRoot && !parent.startsWith(realRoot + sep)) return false
    const before = await lstat(full)
    if (!sameFile(before, identity)) return false
    await writeFile(temporary, text, { flag: 'wx', mode: before.mode & 0o777 })
    await chmod(temporary, before.mode & 0o777)
    if (!sameFile(await lstat(full), identity)) throw new Error('fichier remplacé')
    await rename(temporary, full)
    return true
  } catch {
    await unlink(temporary).catch(() => {})
    return false
  }
}

import { constants } from 'node:fs'
import { chmod, lstat, open, realpath, rename, unlink, writeFile, type FileHandle } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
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

// Mode Git de l'entrée dans la révision (040000 dossier, 100644 fichier, 120000 lien), null si absente.
// Une erreur de lecture est propagée : elle ne veut jamais dire « absente ».
export async function entryMode(repo: string, ref: string, path: string): Promise<string | null> {
  const [mode = ''] = (await gitAt(repo, ['ls-tree', ref, '--', path])).split(/[ \t]/)
  return mode || null
}

// Plafond de chemins par commande ls-tree : borne la ligne de commande quand les chemins sont nombreux.
export const LS_TREE_BATCH_PATHS = 200

// ls-tree n'affiche pas un dossier quand un autre chemin demandé passe par lui : on groupe donc par profondeur
// (deux chemins de même profondeur ne s'emboîtent jamais), puis par paquets bornés.
function batchesByDepth(paths: string[]): string[][] {
  const depths = new Map<number, string[]>()
  for (const path of paths) {
    const depth = path.split('/').length
    const group = depths.get(depth) ?? []
    group.push(path)
    depths.set(depth, group)
  }
  return [...depths.values()].flatMap((group) =>
    Array.from({ length: Math.ceil(group.length / LS_TREE_BATCH_PATHS) }, (_, index) =>
      group.slice(index * LS_TREE_BATCH_PATHS, (index + 1) * LS_TREE_BATCH_PATHS)))
}

// Modes Git des chemins présents dans la révision (les absents n'ont pas d'entrée). Le nombre de commandes dépend
// de la profondeur et du nombre de paquets, pas d'un processus par chemin. Une erreur de lecture est propagée :
// elle ne veut jamais dire « absent ».
export async function entryModes(repo: string, ref: string, paths: string[]): Promise<Map<string, string>> {
  const modes = new Map<string, string>()
  for (const batch of batchesByDepth(paths)) {
    // --literal-pathspecs : un chemin qui commence par « : » est un nom de fichier, pas un pathspec magique.
    const listed = await gitAt(repo, ['--literal-pathspecs', 'ls-tree', '-z', ref, '--', ...batch])
    for (const entry of listed.split('\0').filter(Boolean)) modes.set(entry.slice(entry.indexOf('\t') + 1), entry.slice(0, entry.indexOf(' ')))
  }
  return modes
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

// Ce qui identifie le fichier lu : inode, taille, date de modification et empreinte du contenu relu par le descripteur.
type Identity = { dev: number; ino: number; size: number; mtimeMs: number; digest: string }
type Read = { bytes: Buffer; identity: Identity }

async function readOpened(handle: FileHandle, exclusive: boolean): Promise<Read | 'unreadable'> {
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > MAX_READ_BYTES || (exclusive && info.nlink > 1)) return 'unreadable'
    const bytes = await readBounded(handle)
    if (!bytes) return 'unreadable'
    const digest = createHash('sha256').update(bytes).digest('hex')
    return { bytes, identity: { dev: info.dev, ino: info.ino, size: bytes.length, mtimeMs: info.mtimeMs, digest } }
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

// Le chemin désigne-t-il encore exactement le fichier lu ? Relu par un nouveau descripteur : inode, taille, mtime,
// contenu, et un seul lien.
async function unchanged(root: string, path: string, identity: Identity): Promise<boolean> {
  const current = await readRegularBytes(root, path)
  return typeof current !== 'string' && Object.entries(identity).every(([key, value]) => current.identity[key as keyof Identity] === value)
}

// Remplace un fichier lu plus tôt, sans jamais modifier son inode : le nouveau contenu va dans un fichier temporaire
// du même dossier (même mode), renommé par-dessus. Juste avant le renommage, le fichier est relu et doit être
// identique à celui lu (dev, ino, taille, mtime, empreinte, un seul lien). Sinon rien n'est écrit : false.
// shortcut: Node n'a pas de renommage relatif à un descripteur de dossier ; une édition entre cette dernière relecture
// et le renommage reste perdue. Le worktree est créé par l'appli et personne d'autre n'y écrit : à revoir si l'appli
// écrit un jour dans un worktree partagé (alors passer par un verrou ou un appel système renameat2).
export async function rewriteRegular(root: string, path: string, text: string, identity: Identity): Promise<boolean> {
  const full = join(root, path)
  const temporary = join(dirname(full), `.${basename(path)}.wu-${randomUUID()}`)
  try {
    if (!(await unchanged(root, path, identity))) return false
    const mode = (await lstat(full)).mode & 0o777
    await writeFile(temporary, text, { flag: 'wx', mode })
    await chmod(temporary, mode)
    if (!(await unchanged(root, path, identity))) throw new Error('fichier modifié depuis la lecture')
    await rename(temporary, full)
    return true
  } catch {
    await unlink(temporary).catch(() => {})
    return false
  }
}

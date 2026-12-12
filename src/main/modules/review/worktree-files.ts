import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { dirname, join } from 'node:path'
import { open, rename, unlink, type FileHandle } from 'node:fs/promises'
import { insideWorktree, MAX_FILE_MIB, readCapped, withWorktreeEntry } from './changes'

const MAX_BYTES = MAX_FILE_MIB * 1024 * 1024
const CHANGED_ON_DISK = 'Le fichier a changé sur le disque, rechargez-le (fermez puis rouvrez l’onglet).'
const INVALID_ENCODING = 'Fichier binaire ou encodage UTF-8 invalide : édition refusée.'
const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const TOO_BIG = `Fichier trop gros (plus de ${MAX_FILE_MIB} Mio).`
const READ_ONLY = 'Fichier en lecture seule : enregistrement refusé.'

// Ouvre sans suivre de lien symbolique et refuse tout ce qui n'est pas un fichier ordinaire ou trop gros.
// La taille est lue sur le descripteur ouvert : le fichier a pu grossir depuis son affichage.
async function openRegular(fullPath: string, flags: number) {
  const file = await open(fullPath, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  const info = await file.stat()
  if (!info.isFile() || info.size > MAX_BYTES) {
    await file.close()
    throw new Error(info.isFile() ? TOO_BIG : 'Ce n’est pas un fichier ordinaire.')
  }
  return file
}

// Le fstat ne suffit pas : le fichier peut grossir ensuite, la lecture est donc plafonnée.
async function readWithinLimit(file: FileHandle): Promise<Buffer> {
  const content = await readCapped(file, MAX_BYTES)
  if (content.length > MAX_BYTES) throw new Error(TOO_BIG)
  return content
}

// Relit la destination juste avant de la remplacer : une écriture ou suppression tierce depuis le premier contrôle est un conflit.
async function assertUnchanged(fullPath: string, fingerprint: string) {
  const file = await openRegular(fullPath, constants.O_RDONLY).catch((error: NodeJS.ErrnoException) => {
    throw error.code === 'ENOENT' ? new Error(CHANGED_ON_DISK) : error
  })
  try {
    if (sha256(await readWithinLimit(file)) !== fingerprint) throw new Error(CHANGED_ON_DISK)
  } finally {
    await file.close()
  }
}

export async function readWorktreeFile(repo: string, path: string): Promise<{ binary: boolean; content: string; fingerprint: string }> {
  return withWorktreeEntry(repo, insideWorktree(repo, path), async (fullPath) => {
    const file = await openRegular(fullPath, constants.O_RDONLY)
    try {
      const buffer = await readWithinLimit(file)
      const fingerprint = sha256(buffer)
      try {
        if (buffer.includes(0)) throw new Error(INVALID_ENCODING)
        return { binary: false, content: utf8Decoder.decode(buffer), fingerprint }
      } catch {
        return { binary: true, content: '', fingerprint }
      }
    } finally {
      await file.close()
    }
  })
}

// Écrit un fichier qui existe déjà : l'éditeur ne crée ni ne supprime rien.
// `fingerprint` est celle du contenu lu à l'ouverture : on refuse d'écraser ce qu'un autre a écrit depuis.
// Le nom temporaire ne dépend pas du fichier cible : un nom de 255 octets reste enregistrable.
// shortcut: une écriture tierce entre le dernier contrôle et rename passe encore (Node n'expose pas RENAME_EXCHANGE) ; rename change l'inode (liens durs), ne recopie ni propriétaire, ACL ni attributs étendus, et un crash peut laisser *.tmp ; revoir avec verrou et nettoyage au démarrage.
export async function writeWorktreeFile(
  repo: string, path: string, content: string, fingerprint: string,
): Promise<{ fingerprint: string }> {
  if (Buffer.byteLength(content) > MAX_BYTES) throw new Error(`Contenu trop gros (plus de ${MAX_FILE_MIB} Mio).`)
  return withWorktreeEntry(repo, insideWorktree(repo, path), async (fullPath) => {
    // O_RDWR fait refuser par le noyau un fichier que l'utilisateur ne peut pas écrire, que rename remplacerait sinon.
    const file = await openRegular(fullPath, constants.O_RDWR).catch((error: NodeJS.ErrnoException) => {
      throw error.code === 'EACCES' || error.code === 'EPERM' ? new Error(READ_ONLY) : error
    })
    let tempPath: string | undefined
    try {
      const current = await readWithinLimit(file)
      if (sha256(current) !== fingerprint) throw new Error(CHANGED_ON_DISK)
      try {
        if (current.includes(0)) throw new Error(INVALID_ENCODING)
        utf8Decoder.decode(current)
      } catch {
        throw new Error(INVALID_ENCODING)
      }
      const mode = (await file.stat()).mode & 0o7777
      tempPath = join(dirname(fullPath), `.${randomUUID()}.tmp`)
      const temp = await open(tempPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, mode)
      try {
        await temp.writeFile(content)
        await temp.chmod(mode)
        await temp.sync()
      } finally {
        await temp.close()
      }
      await assertUnchanged(fullPath, fingerprint)
      await rename(tempPath, fullPath)
      tempPath = undefined
      return { fingerprint: sha256(content) }
    } finally {
      await file.close()
      if (tempPath) await unlink(tempPath).catch(() => undefined)
    }
  })
}

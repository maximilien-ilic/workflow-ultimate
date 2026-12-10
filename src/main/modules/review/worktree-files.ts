import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { insideWorktree, MAX_FILE_MIB, withWorktreeEntry } from './changes'

const MAX_BYTES = MAX_FILE_MIB * 1024 * 1024
const BINARY_SAMPLE_BYTES = 8000
const CHANGED_ON_DISK = 'Le fichier a changé sur le disque, rechargez-le (fermez puis rouvrez l’onglet).'
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const TOO_BIG = `Fichier trop gros (plus de ${MAX_FILE_MIB} Mio).`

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

export async function readWorktreeFile(repo: string, path: string): Promise<{ binary: boolean; content: string; fingerprint: string }> {
  return withWorktreeEntry(repo, insideWorktree(repo, path), async (fullPath) => {
    const file = await openRegular(fullPath, constants.O_RDONLY)
    try {
      const buffer = await file.readFile()
      const fingerprint = sha256(buffer)
      if (buffer.subarray(0, BINARY_SAMPLE_BYTES).includes(0)) return { binary: true, content: '', fingerprint }
      return { binary: false, content: buffer.toString('utf8'), fingerprint }
    } finally {
      await file.close()
    }
  })
}

// Écrit un fichier qui existe déjà : l'éditeur ne crée ni ne supprime rien.
// `fingerprint` est celle du contenu lu à l'ouverture : on refuse d'écraser ce qu'un autre a écrit depuis.
// shortcut: une écriture tierce entre la comparaison et la troncature passe encore, à revoir si un verrou devient disponible.
export async function writeWorktreeFile(
  repo: string, path: string, content: string, fingerprint: string,
): Promise<{ fingerprint: string }> {
  if (Buffer.byteLength(content) > MAX_BYTES) throw new Error(`Contenu trop gros (plus de ${MAX_FILE_MIB} Mio).`)
  return withWorktreeEntry(repo, insideWorktree(repo, path), async (fullPath) => {
    const file = await openRegular(fullPath, constants.O_RDWR)
    try {
      // Lecture positionnée : la position d'écriture reste au début.
      const current = Buffer.concat(await file.createReadStream({ start: 0, autoClose: false }).toArray())
      if (sha256(current) !== fingerprint) throw new Error(CHANGED_ON_DISK)
      await file.truncate()
      await file.writeFile(content)
      return { fingerprint: sha256(content) }
    } finally {
      await file.close()
    }
  })
}

import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { insideWorktree, MAX_FILE_MIB, withWorktreeEntry } from './changes'

const MAX_BYTES = MAX_FILE_MIB * 1024 * 1024
const BINARY_SAMPLE_BYTES = 8000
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

export async function readWorktreeFile(repo: string, path: string): Promise<{ binary: boolean; content: string }> {
  return withWorktreeEntry(repo, insideWorktree(repo, path), async (fullPath) => {
    const file = await openRegular(fullPath, constants.O_RDONLY)
    try {
      const buffer = await file.readFile()
      if (buffer.subarray(0, BINARY_SAMPLE_BYTES).includes(0)) return { binary: true, content: '' }
      return { binary: false, content: buffer.toString('utf8') }
    } finally {
      await file.close()
    }
  })
}

// Écrit un fichier qui existe déjà : l'éditeur ne crée ni ne supprime rien.
export async function writeWorktreeFile(repo: string, path: string, content: string): Promise<void> {
  if (Buffer.byteLength(content) > MAX_BYTES) throw new Error(`Contenu trop gros (plus de ${MAX_FILE_MIB} Mio).`)
  return withWorktreeEntry(repo, insideWorktree(repo, path), async (fullPath) => {
    const file = await openRegular(fullPath, constants.O_WRONLY)
    try {
      await file.truncate()
      await file.writeFile(content)
    } finally {
      await file.close()
    }
  })
}

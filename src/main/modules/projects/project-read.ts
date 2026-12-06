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

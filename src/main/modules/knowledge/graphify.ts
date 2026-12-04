import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export const GRAPHIFY_TIMEOUT_MS = 10 * 60_000
const GRAPHIFY_VERSION_TIMEOUT_MS = 30_000
const GRAPHIFY_MAX_OUTPUT_BYTES = 1_000_000
// Priorité la plus basse : la reconstruction en arrière-plan ne doit pas gêner les agents.
export const BACKGROUND_NICE = '19'

export class GraphifyMissingError extends Error {
  constructor(bin: string, options?: ErrorOptions) {
    super(
      `graphify est introuvable (${bin}). Installez-le avec « uv tool install graphifyy » ` +
        'ou indiquez son chemin dans WU_GRAPHIFY_BIN.',
      options,
    )
    this.name = 'GraphifyMissingError'
  }
}

type BuildOptions = { bin: string; projectPath: string; outDir: string; background: boolean }
type ExecFailure = Error & { code?: string | number; killed?: boolean; stderr?: string }

async function run(bin: string, args: string[], background: boolean): Promise<void> {
  const [file, fileArgs] = background ? ['nice', ['-n', BACKGROUND_NICE, bin, ...args]] as const : [bin, args] as const
  try {
    await exec(file, fileArgs, { timeout: GRAPHIFY_TIMEOUT_MS, maxBuffer: GRAPHIFY_MAX_OUTPUT_BYTES })
  } catch (error) {
    const { killed, stderr, message } = error as ExecFailure
    const reason = killed ? `délai de ${GRAPHIFY_TIMEOUT_MS / 60_000} min dépassé` : stderr?.trim() || message
    throw new Error(`graphify ${args[0]} a échoué : ${reason}`, { cause: error })
  }
}

async function assertInstalled(bin: string): Promise<void> {
  try {
    await exec(bin, ['--version'], { timeout: GRAPHIFY_VERSION_TIMEOUT_MS })
  } catch (error) {
    if ((error as ExecFailure).code === 'ENOENT') throw new GraphifyMissingError(bin, { cause: error })
    throw new Error(`graphify ne répond pas : ${(error as Error).message}`, { cause: error })
  }
}

// La sortie va dans `outDir/graphify-out/` (dossier de données de l'appli) : le projet n'est jamais modifié.
// `--code-only` et `--no-label` évitent tout appel à un modèle.
export async function buildGraph({ bin, projectPath, outDir, background }: BuildOptions): Promise<void> {
  await assertInstalled(bin)
  await mkdir(outDir, { recursive: true })
  await run(bin, ['extract', projectPath, '--code-only', '--out', outDir], background)
  await run(bin, ['cluster-only', outDir, '--no-label'], background)
}

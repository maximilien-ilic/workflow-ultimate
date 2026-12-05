import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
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

export function remainingTime(deadline: number): number {
  const remaining = Math.ceil(deadline - performance.now())
  if (remaining <= 0) throw new Error(timeoutMessage())
  return remaining
}

const timeoutMessage = () => `délai de ${GRAPHIFY_TIMEOUT_MS / 60_000} min dépassé`

async function run(bin: string, args: string[], background: boolean, cwd: string, deadline: number): Promise<void> {
  const [file, fileArgs] = background ? ['nice', ['-n', BACKGROUND_NICE, bin, ...args]] as const : [bin, args] as const
  const timeout = remainingTime(deadline)
  try {
    await exec(file, fileArgs, { cwd, timeout, killSignal: 'SIGKILL', maxBuffer: GRAPHIFY_MAX_OUTPUT_BYTES })
  } catch (error) {
    const { killed, stderr, message } = error as ExecFailure
    const reason = killed ? timeoutMessage() : stderr?.trim() || message
    throw new Error(`graphify ${args[0]} a échoué : ${reason}`, { cause: error })
  }
}

async function assertInstalled(bin: string, cwd: string, deadline: number): Promise<void> {
  const timeout = Math.min(GRAPHIFY_VERSION_TIMEOUT_MS, remainingTime(deadline))
  try {
    await exec(bin, ['--version'], { cwd, timeout, killSignal: 'SIGKILL' })
  } catch (error) {
    if ((error as ExecFailure).code === 'ENOENT') throw new GraphifyMissingError(bin, { cause: error })
    throw new Error(`graphify ne répond pas : ${(error as Error).message}`, { cause: error })
  }
}

// `--code-only` et `--no-label` évitent tout appel à un modèle.
export async function buildGraph(
  { bin, projectPath, outDir, background }: BuildOptions,
  deadline = performance.now() + GRAPHIFY_TIMEOUT_MS,
): Promise<void> {
  await mkdir(outDir, { recursive: true })
  const executable = bin.includes('/') ? resolve(bin) : bin
  await assertInstalled(executable, outDir, deadline)
  await run(executable, ['extract', projectPath, '--code-only', '--out', outDir], background, outDir, deadline)
  await run(executable, ['cluster-only', outDir, '--no-label'], background, outDir, deadline)
  remainingTime(deadline)
}

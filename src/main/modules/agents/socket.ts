import { maxProposalBytes } from '../../../shared/memory'
import { createHash } from 'node:crypto'
import { chmodSync, lstatSync, unlinkSync, type Stats } from 'node:fs'
import { lstat, mkdir, realpath, stat } from 'node:fs/promises'
import { createConnection, createServer, type Server, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import type { QuotaWindow } from '../../../shared/credits'
import type { AgentActivity } from '../../../shared/ipc'
import type { AgentEvent } from './state'

const maxLineBytes = 64 * 1024
const maxSocketPathBytes = 107
const cliSocketName = /^(workflow-ultimate|agent)-[0-9a-f]{8}-cli\.sock$/
const unavailableRuntimeErrors = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'])
const agentKind = z.enum(['claude-code', 'codex'])
const quotaWindow = z.strictObject({
  usedPercent: z.number().min(0).max(1000),
  resetsAt: z.number().int().nonnegative().nullable(),
  windowMinutes: z.number().int().positive().nullable(),
}) satisfies z.ZodType<QuotaWindow>
export const agentHookEventSchema = z.union([
  z.strictObject({ type: z.enum(['prompt-submitted', 'needs-input', 'turn-finished', 'error']) }),
  z.strictObject({ type: z.literal('session-ready') }),
  z.strictObject({
    type: z.literal('activity'),
    activity: z.enum(['code', 'tests', 'review', 'other']) satisfies z.ZodType<AgentActivity>,
  }),
  z.strictObject({ type: z.literal('rate-limits'), windows: z.array(quotaWindow).min(1).max(4) }),
]) satisfies z.ZodType<
  | Exclude<AgentEvent, { type: 'pty-exit' }>
  | { type: 'session-ready' }
  | { type: 'activity'; activity: AgentActivity }
  | { type: 'rate-limits'; windows: QuotaWindow[] }
>
const envelope = z.strictObject({
  sessionId: z.uuid(),
  agent: agentKind,
  event: agentHookEventSchema,
  ts: z.number().int().nonnegative(),
  proposal: z.string().max(maxProposalBytes).refine(value=>Buffer.byteLength(value)<=maxProposalBytes).optional(),
  externalId: z.uuid().optional(),
})

export type AgentKind = z.output<typeof agentKind>
export type AgentSocketEvent = z.output<typeof envelope>
export type AgentSocket = { path: string; close: () => Promise<void> }

type SocketOptions = {
  path?: string
  sessionAgent: (sessionId: string) => AgentKind | undefined
  onEvent: (event: AgentSocketEvent) => void
  warn?: (message: string) => void
}

const errno = (error: unknown) => (error as NodeJS.ErrnoException).code

function isPrivateDirectory(info: Stats): boolean {
  return info.isDirectory() && info.uid === process.getuid?.() && (info.mode & 0o077) === 0
}

// Un chemin reçu de l'environnement (WU_CLI_SOCKET) : mêmes exigences que pour nos propres sockets.
export async function isOwnCliSocket(path: string): Promise<boolean> {
  if (!isAbsolute(path) || Buffer.byteLength(path) > maxSocketPathBytes) return false
  if (!cliSocketName.test(basename(path))) return false
  try {
    const file = await lstat(path) // sans suivre un lien symbolique
    return file.isSocket() && file.uid === process.getuid?.() && isPrivateDirectory(await stat(dirname(path)))
  } catch {
    return false
  }
}

export async function agentSocketPath({
  env = process.env,
  home = homedir(),
  profile,
}: { env?: NodeJS.ProcessEnv; home?: string; profile?: string } = {}): Promise<string> {
  const suffix = profile ? `-${profile}.sock` : '.sock'
  const runtime = env['XDG_RUNTIME_DIR']
  if (runtime && isAbsolute(runtime)) {
    try {
      const directory = await realpath(runtime)
      const path = join(directory, 'workflow-ultimate' + suffix)
      if (Buffer.byteLength(path) <= maxSocketPathBytes && isPrivateDirectory(await stat(directory)))
        return path
    } catch (error) {
      const code = errno(error)
      if (!code || !unavailableRuntimeErrors.has(code)) throw error
    }
  }

  const state = env['XDG_STATE_HOME']
  return join(state && isAbsolute(state) ? state : join(home, '.local/state'), 'workflow-ultimate', 'agent' + suffix)
}

function listen(server: Server, path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, () => {
      server.off('error', reject)
      resolve()
    })
  })
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
}

function isListening(path: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const client = createConnection(path)
    const timer = setTimeout(() => {
      client.destroy()
      reject(new Error(`L’état du socket ${path} est indéterminé`))
    }, 350)

    client.once('connect', () => {
      clearTimeout(timer)
      client.destroy()
      resolve(true)
    })
    client.once('error', (error) => {
      clearTimeout(timer)
      if (errno(error) === 'ECONNREFUSED') resolve(false)
      else reject(error)
    })
  })
}

async function removeStaleSocket(path: string): Promise<void> {
  try {
    const previous = lstatSync(path)
    if (!previous.isSocket() || previous.uid !== process.getuid?.()) {
      throw new Error(`Le chemin ${path} est occupé par un fichier qui n’est pas notre socket`)
    }
    if (await isListening(path)) throw new Error(`Le socket ${path} est déjà utilisé`)

    const current = lstatSync(path)
    if (current.dev !== previous.dev || current.ino !== previous.ino) {
      throw new Error(`Le socket ${path} a changé pendant la vérification`)
    }
    unlinkSync(path)
  } catch (error) {
    if (errno(error) !== 'ENOENT') throw error
  }
}

function acceptLines(client: Socket, onLine: (line: string) => void, warn: (message: string) => void): void {
  let fragments: Buffer[] = []
  let bytes = 0
  let discarding = false
  client.on('data', (chunk: Buffer) => {
    let start = 0
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start)
      const end = newline === -1 ? chunk.length : newline
      if (!discarding) {
        bytes += end - start
        if (bytes > maxLineBytes) {
          warn('Ligne du socket trop longue (maximum 64 Kio)')
          fragments = []
          discarding = true
        } else if (end > start) {
          fragments.push(chunk.subarray(start, end))
        }
      }
      if (newline === -1) break
      if (!discarding) onLine(Buffer.concat(fragments, bytes).toString('utf8'))
      fragments = []
      bytes = 0
      discarding = false
      start = newline + 1
    }
  })
  client.on('error', () => warn('Erreur de connexion au socket'))
}

// Socket Unix privé (dossier 0700, socket 0600) qui lit des lignes JSON ; partagé avec la CLI (shell).
export async function servePrivateSocket(
  path: string,
  onLine: (line: string, client: Socket) => void,
  warn: (message: string) => void,
): Promise<AgentSocket> {
  if (!isAbsolute(path) || Buffer.byteLength(path) > maxSocketPathBytes) {
    throw new Error('Chemin du socket invalide (absolu, 107 octets au plus)')
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const directory = await realpath(dirname(path))
  if (!isPrivateDirectory(await stat(directory))) {
    throw new Error(
      `Le dossier du socket doit être privé et appartenir à l’utilisateur (${directory})`,
    )
  }
  const endpoint = join(directory, basename(path))
  if (Buffer.byteLength(endpoint) > maxSocketPathBytes) throw new Error('Chemin réel du socket trop long')

  const clients = new Set<Socket>()
  const server = createServer((client) => {
    clients.add(client)
    client.on('close', () => clients.delete(client))
    acceptLines(client, (line) => onLine(line, client), warn)
  })

  let closing: Promise<void> | undefined
  const stop = () => {
    if (closing) return closing
    closing = close(server)
    for (const client of clients) client.destroy()
    return closing
  }

  // Verrou de démarrage Linux sans fichier, libéré même si un processus plante.
  const lockName = '\0workflow-ultimate-agent-start-' + createHash('sha256').update(endpoint).digest('hex')
  const lock = createServer((client) => client.destroy())
  await listen(lock, lockName)
  try {
    try {
      await listen(server, endpoint)
    } catch (error) {
      if (errno(error) !== 'EADDRINUSE') throw error
      await removeStaleSocket(endpoint)
      await listen(server, endpoint)
    }

    server.on('error', () => warn('Erreur du serveur de socket'))
    try {
      chmodSync(endpoint, 0o600)
    } catch (error) {
      await stop()
      throw error
    }
  } finally {
    await close(lock)
  }

  return { path, close: stop }
}

export async function startAgentSocket(options: SocketOptions): Promise<AgentSocket> {
  const path = options.path ?? (await agentSocketPath())
  const warn = options.warn ?? console.warn
  return servePrivateSocket(path, (line) => {
    let raw: unknown
    try {
      raw = JSON.parse(line)
    } catch {
      warn('JSON invalide sur le socket agents')
      return
    }
    const parsed = envelope.safeParse(raw)
    if (!parsed.success) {
      warn('Événement invalide sur le socket agents')
      return
    }

    const event = parsed.data
    if (options.sessionAgent(event.sessionId) !== event.agent) {
      warn('Événement du socket agents ignoré (session inconnue ou agent différent)')
      return
    }
    options.onEvent(event)
  }, warn)
}

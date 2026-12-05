import { spawn } from 'node:child_process'
import type { QuotaWindow } from '../../../shared/credits'
import { agentEnv } from './agent-env'

// Interface expérimentale de `codex app-server` (JSON-RPC par lignes sur stdio) : toute surprise donne « inconnu ».
export const CODEX_QUOTA_TIMEOUT_MS = 10_000
const INITIALIZE_ID = 1
const RATE_LIMITS_ID = 2
const CLIENT_INFO = { name: 'workflow-ultimate', version: '1' }
const SECONDS = 1000

type RawWindow = { usedPercent?: unknown; resetsAt?: unknown; windowDurationMins?: unknown }

const numberOrNull = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

function toWindow(raw: unknown): QuotaWindow | null {
  const { usedPercent, resetsAt, windowDurationMins } = (raw ?? {}) as RawWindow
  const used = numberOrNull(usedPercent)
  if (used === null) return null
  const resets = numberOrNull(resetsAt)
  return { usedPercent: used, resetsAt: resets === null ? null : resets * SECONDS, windowMinutes: numberOrNull(windowDurationMins) }
}

// Réponse de `account/rateLimits/read` → fenêtres connues. Lève si la forme n'est pas celle attendue.
export function parseCodexRateLimits(result: unknown): QuotaWindow[] {
  const limits = (result as { rateLimits?: { primary?: unknown; secondary?: unknown } } | null)?.rateLimits
  if (!limits || typeof limits !== 'object') throw new Error('réponse Codex sans rateLimits')
  const windows = [toWindow(limits.primary), toWindow(limits.secondary)].filter((w) => w !== null)
  if (windows.length === 0) throw new Error('réponse Codex sans fenêtre de quota')
  return windows
}

// Une ligne de réponse plus longue n'est pas un message du serveur : on abandonne au lieu de grossir sans fin.
const MAX_LINE_BYTES = 1024 * 1024
export const KILL_GRACE_MS = 2000

export type CodexQuotaOptions = {
  bin: string
  timeoutMs?: number
  env?: NodeJS.ProcessEnv
  // Fermeture de l'appli : le processus en cours est arrêté.
  signal?: AbortSignal
  // Délai après SIGTERM avant SIGKILL.
  killGraceMs?: number
}

export function readCodexQuota({ bin, timeoutMs = CODEX_QUOTA_TIMEOUT_MS, env, signal, killGraceMs = KILL_GRACE_MS }: CodexQuotaOptions): Promise<QuotaWindow[]> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('lecture annulée'))
    const child = spawn(bin, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], env: agentEnv('codex', env) })
    let buffer = ''
    let settled = false
    let outcome: () => void = () => {}
    const exited = () => child.exitCode !== null || child.signalCode !== null
    // Le résultat n'est rendu qu'une fois le processus terminé : aucun serveur Codex ne survit à la lecture.
    const deliver = () => {
      clearTimeout(killTimer)
      outcome()
    }
    let killTimer: ReturnType<typeof setTimeout> | undefined
    const finish = (error: Error | null, windows?: QuotaWindow[]) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      outcome = () => (error ? reject(error) : resolve(windows!))
      if (exited()) return deliver()
      child.once('exit', deliver)
      child.kill()
      killTimer = setTimeout(() => child.kill('SIGKILL'), killGraceMs)
      killTimer.unref()
    }
    const onAbort = () => finish(new Error('lecture annulée'))
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => finish(new Error('Codex n’a pas répondu à temps')), timeoutMs)
    const send = (message: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')

    function onMessage(line: string) {
      let message: { id?: number; result?: unknown; error?: { message?: string } } | null
      try {
        message = JSON.parse(line)
      } catch {
        return
      }
      if (!message || typeof message !== 'object') return finish(new Error('réponse Codex inattendue'))
      if (message.error) return finish(new Error(message.error.message ?? 'erreur Codex'))
      if (message.id === INITIALIZE_ID) {
        send({ method: 'initialized' })
        send({ id: RATE_LIMITS_ID, method: 'account/rateLimits/read' })
      } else if (message.id === RATE_LIMITS_ID) {
        try {
          finish(null, parseCodexRateLimits(message.result))
        } catch (error) {
          finish(error as Error)
        }
      }
    }

    // Pas de processus (binaire absent) : aucune sortie à attendre.
    child.once('error', (error) => {
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      reject(error)
    })
    child.once('exit', () => finish(new Error('Codex s’est arrêté avant de répondre')))
    child.stdin.on('error', () => {})
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
        onMessage(buffer.slice(0, end))
        buffer = buffer.slice(end + 1)
      }
      if (buffer.length > MAX_LINE_BYTES) finish(new Error('réponse Codex trop longue'))
    })
    send({ id: INITIALIZE_ID, method: 'initialize', params: { clientInfo: CLIENT_INFO } })
  })
}

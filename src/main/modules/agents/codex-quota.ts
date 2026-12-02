import { spawn } from 'node:child_process'
import type { QuotaWindow } from '../../../shared/credits'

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

export type CodexQuotaOptions = { bin: string; timeoutMs?: number; env?: NodeJS.ProcessEnv }

export function readCodexQuota({ bin, timeoutMs = CODEX_QUOTA_TIMEOUT_MS, env }: CodexQuotaOptions): Promise<QuotaWindow[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], env })
    let buffer = ''
    let settled = false
    const finish = (error: Error | null, windows?: QuotaWindow[]) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.kill()
      if (error) reject(error)
      else resolve(windows!)
    }
    const timer = setTimeout(() => finish(new Error('Codex n’a pas répondu à temps')), timeoutMs)
    const send = (message: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')

    function onMessage(line: string) {
      let message: { id?: number; result?: unknown; error?: { message?: string } }
      try {
        message = JSON.parse(line)
      } catch {
        return
      }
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

    child.once('error', (error) => finish(error))
    child.once('exit', () => finish(new Error('Codex s’est arrêté avant de répondre')))
    child.stdin.on('error', () => {})
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
        onMessage(buffer.slice(0, end))
        buffer = buffer.slice(end + 1)
      }
    })
    send({ id: INITIALIZE_ID, method: 'initialize', params: { clientInfo: CLIENT_INFO } })
  })
}

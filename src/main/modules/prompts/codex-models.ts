import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { CodexModel } from '../../../shared/model-routing'
import { agentEnv } from '../agents/agent-env'

const INITIALIZE_ID = 1
const LIST_ID = 2
export const MODEL_LIST_TIMEOUT_MS = 5000

export function parseModelList(result: unknown): CodexModel[] {
  const data = (result as { data?: unknown } | null | undefined)?.data
  if (!Array.isArray(data)) return []
  return data.flatMap((entry: { model?: unknown; hidden?: unknown; isDefault?: unknown } | null) =>
    typeof entry?.model === 'string' && !entry.hidden
      ? [{ model: entry.model, isDefault: entry.isDefault === true }]
      : [],
  )
}

// Les modèles disponibles dépendent du compte : on les demande à `codex app-server` (méthode model/list).
// Toute panne donne une liste vide, et l'appelant laisse alors Codex choisir son modèle par défaut.
export function listCodexModels(bin: string, timeoutMs = MODEL_LIST_TIMEOUT_MS): Promise<CodexModel[]> {
  return new Promise((resolve) => {
    const child = spawn(bin, ['app-server'], { env: agentEnv('codex'), stdio: ['pipe', 'pipe', 'ignore'] })
    const finish = (models: CodexModel[]) => {
      clearTimeout(timer)
      child.kill()
      resolve(models)
    }
    const timer = setTimeout(() => finish([]), timeoutMs)
    const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`)
    child.on('error', () => finish([]))
    child.on('exit', () => finish([]))
    child.stdin.on('error', () => finish([]))
    createInterface({ input: child.stdout }).on('line', (line) => {
      const message = parseLine(line)
      if (message?.id === INITIALIZE_ID) {
        send({ method: 'initialized' })
        send({ id: LIST_ID, method: 'model/list', params: {} })
      }
      if (message?.id === LIST_ID) finish(parseModelList(message.result))
    })
    send({ id: INITIALIZE_ID, method: 'initialize', params: { clientInfo: { name: 'workflow-ultimate', version: '1' } } })
  })
}

function parseLine(line: string): { id?: number; result?: unknown } | null {
  try {
    return JSON.parse(line) as { id?: number; result?: unknown }
  } catch {
    return null
  }
}

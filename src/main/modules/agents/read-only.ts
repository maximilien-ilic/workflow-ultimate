import { execFile } from 'node:child_process'
import { agentEnv } from './agent-env'
import type { AgentKind } from './socket'

type Choice = { model?: string; effort?: string }
const TIMEOUT_MS = 5 * 60_000
const MAX_OUTPUT_BYTES = 1_000_000

export function readOnlyArgs(agent: AgentKind, choice?: Choice): string[] {
  if (agent === 'claude-code')
    return [
      '--print', '--permission-mode', 'plan',
      ...(choice?.model ? ['--model', choice.model] : []),
      ...(choice?.effort ? ['--effort', choice.effort] : []),
    ]
  return [
    'exec', '--sandbox', 'read-only',
    ...(choice?.model ? ['-m', choice.model] : []),
    ...(choice?.effort ? ['-c', `model_reasoning_effort=${JSON.stringify(choice.effort)}`] : []),
  ]
}

export function runReadOnlyAgent(agent: AgentKind, bin: string, args: string[], cwd: string, input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { cwd, env: agentEnv(agent), timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES }, (error, stdout) => {
      if (error) reject(new Error('Le lancement de l’agent en lecture seule a échoué.', { cause: error }))
      else resolve(stdout)
    })
    // Un CLI qui s’arrête avant d’avoir lu son entrée fournit son erreur via execFile.
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}

import { spawn } from 'node:child_process'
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

// Restriction réelle ajoutée au mode lecture seule (relecteur #424, restructuration #472) : Claude Code ne garde que
// Read, Grep et Glob, sans serveur MCP ni hook ; Codex ne demande jamais d'approbation et n'écrit pas de session.
export function restrictedArgs(agent: AgentKind): string[] {
  return agent === 'claude-code'
    ? ['--restricted', '--tools', 'Read,Grep,Glob', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}']
    : ['-c', 'approval_policy="never"', '--ephemeral']
}

// Le prompt arrive sur l'entrée standard, jamais en argument : tout le système peut lire les arguments d'un processus.
// Claude Code lit son entrée sans prompt positionnel ; `codex exec` la lit avec `-`.
export const stdinPromptArgs = (agent: AgentKind): string[] => (agent === 'codex' ? ['--', '-'] : [])

const FAILURE_MESSAGE = 'Le lancement de l’agent en lecture seule a échoué.'
const TIMEOUT_MESSAGE = 'L’agent en lecture seule a dépassé le délai imparti.'

// Le délai rend la main sans attendre le CLI : un CLI qui ignore SIGTERM, ou dont un enfant garde la sortie ouverte,
// ne fermerait jamais ses flux. Le groupe de processus (detached) est tué en entier.
export function runReadOnlyAgent(
  agent: AgentKind, bin: string, args: string[], cwd: string, input?: string, timeoutMs = TIMEOUT_MS,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, env: agentEnv(agent), detached: true, stdio: ['pipe', 'pipe', 'ignore'] })
    const chunks: Buffer[] = []
    let size = 0
    const stop = (error: Error) => {
      clearTimeout(timer)
      killGroup(child.pid)
      reject(error)
    }
    const timer = setTimeout(() => stop(new Error(TIMEOUT_MESSAGE)), timeoutMs)
    child.once('error', (cause) => stop(new Error(FAILURE_MESSAGE, { cause })))
    child.once('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(Buffer.concat(chunks).toString('utf8'))
      else reject(new Error(FAILURE_MESSAGE, { cause: new Error(`code de sortie ${code}`) }))
    })
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_OUTPUT_BYTES) stop(new Error(FAILURE_MESSAGE, { cause: new Error('sortie trop longue') }))
      else chunks.push(chunk)
    })
    // Un CLI qui s’arrête avant d’avoir lu son entrée fournit son erreur par son code de sortie.
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

export function killGroup(pid: number | undefined): void {
  if (pid === undefined) return
  // shortcut: un descendant qui ouvre sa propre session sort du groupe ; isoler le CLI dans un cgroup si ces descendants doivent aussi être arrêtés.
  try {
    process.kill(-pid, 'SIGKILL')
  } catch { /* le groupe est déjà terminé */ }
}

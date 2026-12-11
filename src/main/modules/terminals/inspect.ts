import { stripVTControlCharacters } from 'node:util'

export type TerminalActivity = { lastOutputAt: number; exitCode?: number; signal?: number }
export type WaitResult = { reason: 'exit'; exitCode: number; signal?: number } | { reason: 'idle' | 'timeout' }

// Une TUI qui travaille redessine en continu (indicateur d'attente) : ce silence la dit inactive.
export const IDLE_QUIET_MS = 3_000
const POLL_MS = 100

// L'abandon efface le timer et rejette : rien ne reste en attente.
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const abort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', abort, { once: true })
  })
}

// shortcut: le texte est lu sans émuler l'écran, une TUI qui place son curseur sort en désordre ;
// passer par un terminal sans affichage si les agents ont besoin de l'écran exact.
export function lastLines(output: string, count: number): string[] {
  const lines = stripVTControlCharacters(output)
    .split('\n')
    .map((line) => {
      const written = line.replace(/\r+$/, '')
      return written.slice(written.lastIndexOf('\r') + 1)
    })
  while (lines.length && !lines.at(-1)?.trim()) lines.pop()
  return lines.slice(-count)
}

// L'objet d'activité est mis à jour sur place : il garde le code de sortie même si le terminal est fermé entre-temps.
export async function waitForTerminal(
  activity: TerminalActivity,
  until: 'exit' | 'idle',
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<WaitResult> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (activity.exitCode !== undefined)
      return { reason: 'exit', exitCode: activity.exitCode, ...(activity.signal && { signal: activity.signal }) }
    if (until === 'idle' && Date.now() - activity.lastOutputAt >= IDLE_QUIET_MS) return { reason: 'idle' }
    if (Date.now() >= deadline) return { reason: 'timeout' }
    await sleep(Math.min(POLL_MS, deadline - Date.now()), signal)
  }
}

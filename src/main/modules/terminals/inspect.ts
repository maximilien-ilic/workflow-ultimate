import { stripVTControlCharacters } from 'node:util'

export type TerminalActivity = { lastOutputAt: number; exitCode?: number }
export type WaitResult = { reason: 'exit'; exitCode: number } | { reason: 'idle' | 'timeout' }

// Une TUI qui travaille redessine en continu (indicateur d'attente) : ce silence la dit inactive.
export const IDLE_QUIET_MS = 3_000
const POLL_MS = 100

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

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
): Promise<WaitResult> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (activity.exitCode !== undefined) return { reason: 'exit', exitCode: activity.exitCode }
    if (until === 'idle' && Date.now() - activity.lastOutputAt >= IDLE_QUIET_MS) return { reason: 'idle' }
    if (Date.now() >= deadline) return { reason: 'timeout' }
    await sleep(Math.min(POLL_MS, deadline - Date.now()))
  }
}

import type { AgentState } from '../../../shared/ipc'
import { lastAgentState, OSC_TAIL_CHARS } from './agent-state-osc'

// Le prompt initial n'est jamais un argument de processus : il attend que l'invite de l'agent soit atteignable,
// c'est-à-dire passée l'écran de confiance du dossier, puis part en collage par le PTY.
// Sans signal après ce délai, on suppose un écran de confiance : la session passe à « attend une réponse ».
export const PROMPT_WAIT_NOTICE_MS = 5_000
// Au-delà, le prompt n'est plus envoyé : erreur visible, prompt copiable dans le terminal de l'agent.
export const PROMPT_READY_TIMEOUT_MS = 10 * 60_000
export const PROMPT_NEVER_READY = 'L’agent n’a pas atteint son invite à temps.'

type Waiting = { text: string; tail: string; signalled: boolean; started: boolean; timers: NodeJS.Timeout[] }

export type InitialPromptHooks = {
  // État de la session tant qu'elle est ouverte, sinon undefined.
  stateOf(sessionId: string): AgentState | undefined
  askAttention(sessionId: string): void
  send(sessionId: string, text: string): Promise<void>
  fail(sessionId: string, text: string, reason: string): void
}

export function createInitialPrompts(hooks: InitialPromptHooks) {
  const waiting = new Map<string, Waiting>()

  function settle(sessionId: string): string | undefined {
    const wait = waiting.get(sessionId)
    if (!wait) return undefined
    wait.timers.forEach(clearTimeout)
    waiting.delete(sessionId)
    return wait.text
  }

  async function ready(sessionId: string) {
    const wait = waiting.get(sessionId)
    if (!wait) return
    if (!wait.started) {
      wait.signalled = true // signal arrivé avant la fin du lancement : envoyé dès qu'il est terminé
      return
    }
    const text = settle(sessionId)!
    // Un hook déjà reçu a fait avancer l'état de la session : on ne le recule pas.
    const state = hooks.stateOf(sessionId)
    if (state !== 'starting' && state !== 'waiting') return
    try {
      await hooks.send(sessionId, text)
    } catch (error) {
      hooks.fail(sessionId, text, (error as Error).message)
    }
  }

  return {
    // Avant le lancement du processus : un signal très rapide ne doit pas être perdu.
    register(sessionId: string, text: string) {
      waiting.set(sessionId, { text, tail: '', signalled: false, started: false, timers: [] })
    },
    // Une fois le processus lancé : les délais courent, et un signal déjà reçu est honoré.
    started(sessionId: string) {
      const wait = waiting.get(sessionId)
      if (!wait) return
      wait.started = true
      wait.timers.push(
        setTimeout(() => hooks.askAttention(sessionId), PROMPT_WAIT_NOTICE_MS),
        setTimeout(() => {
          const text = settle(sessionId)
          if (text !== undefined && hooks.stateOf(sessionId)) hooks.fail(sessionId, text, PROMPT_NEVER_READY)
        }, PROMPT_READY_TIMEOUT_MS),
      )
      if (wait.signalled) void ready(sessionId)
    },
    ready,
    // Sortie du PTY : Codex annonce son invite (idle) ou l'écran de confiance (blocked) par OSC 7501.
    output(sessionId: string, data: string) {
      const wait = waiting.get(sessionId)
      if (!wait) return
      const seen = wait.tail + data
      wait.tail = seen.slice(-OSC_TAIL_CHARS)
      const state = lastAgentState(seen)
      if (state === 'idle') void ready(sessionId)
      else if (state === 'blocked' && wait.started) hooks.askAttention(sessionId)
    },
    forget: settle,
  }
}

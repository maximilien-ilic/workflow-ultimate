import type { AgentState } from '../../../shared/ipc'
import type { AgentSessions } from '../agents/sessions'
import { sleep } from '../terminals/inspect'
import type { createAgentQueue } from './agent-queue'

type Queue = Pick<ReturnType<typeof createAgentQueue>, 'sendMany' | 'list'>
type Agents = Pick<AgentSessions, 'liveState'>
type Send = { sessionId: string; message: string; timeoutSeconds?: number }
type State = AgentState | 'closed'

const POLL_MS = 100

// « done » alors que le message est encore en file : c'est la fin du tour précédent, son envoi suit.
function turnOver(state: State, queued: boolean): boolean {
  if (state === 'done') return !queued
  return state !== 'working' && state !== 'starting'
}

// Envoie par la file de prompts, puis attend, si un délai est donné, la fin du tour de ce message.
// shortcut: la file ne signale pas les tours ; un prompt retiré à la main passe pour envoyé et un prompt
// ajouté derrière le nôtre prolonge l'attente. Suivre chaque envoi par son identifiant si cela gêne.
export async function sendToSession(queue: Queue, agents: Agents, send: Send, signal?: AbortSignal) {
  const { sessionId, message, timeoutSeconds } = send
  const stateNow = (): State => agents.liveState(sessionId) ?? 'closed'
  const [result] = await queue.sendMany([sessionId], message)
  const { status } = result!
  if (status === 'refused') return { id: sessionId, status, state: stateNow() }
  if (!timeoutSeconds) return { id: sessionId, status }
  const itemId = status === 'queued'
    ? queue.list().findLast((item) => item.sessionId === sessionId && item.body === message)?.id
    : undefined
  const deadline = Date.now() + timeoutSeconds * 1000
  for (;;) {
    const queued = queue.list().some((item) => item.id === itemId)
    const outcome = { id: sessionId, status: queued ? 'queued' : 'sent', state: stateNow() }
    if (turnOver(outcome.state, queued)) return outcome
    if (Date.now() >= deadline) return { ...outcome, reason: 'timeout' }
    await sleep(POLL_MS, signal)
  }
}

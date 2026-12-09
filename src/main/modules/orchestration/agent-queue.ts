import type { DatabaseSync } from 'node:sqlite'
import type { PromptSendResult, QueuedPrompt } from '../../../shared/ipc'
import type { AgentSessions } from '../agents/sessions'

type Agents = Pick<AgentSessions, 'liveState' | 'promptable' | 'writePrompt'>
type Notify = (error?: string) => void

const NOT_RUNNING = 'L’agent est fermé : reprenez sa session pour lui envoyer un prompt.'
const IN_ERROR = 'L’agent est en erreur : rien ne lui est envoyé.'

// Collage entre crochets, puis Entrée : le prompt part en un seul message. Les caractères de contrôle
// (dont ESC) sont retirés pour qu'un prompt ne puisse ni fermer le collage ni taper des touches.
export function pastedPrompt(body: string): string {
  return `\x1b[200~${body.replace(/[^\P{Cc}\n\t]/gu, '')}\x1b[201~\r`
}

export function createAgentQueue(db: DatabaseSync, agents: Agents, notify: Notify) {
  const sending = new Set<string>()
  const select = db.prepare('SELECT id, session_id AS sessionId, body FROM agent_prompt_queue ORDER BY session_id, position, id')
  const selectHead = db.prepare(
    'SELECT id, session_id AS sessionId, body FROM agent_prompt_queue WHERE session_id = ? ORDER BY position, id LIMIT 1',
  )
  const list = () => select.all() as QueuedPrompt[]

  function add(sessionId: string, body: string): QueuedPrompt[] {
    if (!db.prepare('SELECT 1 FROM agent_sessions WHERE id = ?').get(sessionId)) throw new Error('Session d’agent inconnue.')
    db.prepare(`
      INSERT INTO agent_prompt_queue (session_id, position, body)
      VALUES (?, (SELECT COALESCE(MAX(position), 0) + 1 FROM agent_prompt_queue WHERE session_id = ?), ?)
    `).run(sessionId, sessionId, body)
    notify()
    return list()
  }

  function update(id: number, body: string): QueuedPrompt[] {
    if (!db.prepare('UPDATE agent_prompt_queue SET body = ? WHERE id = ?').run(body, id).changes)
      throw new Error('Ce prompt a déjà été envoyé ou retiré.')
    notify()
    return list()
  }

  function remove(id: number): QueuedPrompt[] {
    db.prepare('DELETE FROM agent_prompt_queue WHERE id = ?').run(id)
    notify()
    return list()
  }

  function move(id: number, direction: -1 | 1): QueuedPrompt[] {
    const item = db.prepare('SELECT session_id AS sessionId, position FROM agent_prompt_queue WHERE id = ?').get(id) as
      { sessionId: string; position: number } | undefined
    if (!item) return list()
    const comparison = direction < 0 ? '<' : '>'
    const order = direction < 0 ? 'DESC' : 'ASC'
    const neighbour = db.prepare(`
      SELECT id, position FROM agent_prompt_queue WHERE session_id = ? AND position ${comparison} ?
      ORDER BY position ${order} LIMIT 1
    `).get(item.sessionId, item.position) as { id: number; position: number } | undefined
    if (neighbour) {
      const set = db.prepare('UPDATE agent_prompt_queue SET position = ? WHERE id = ?')
      set.run(neighbour.position, id)
      set.run(item.position, neighbour.id)
      notify()
    }
    return list()
  }

  async function flushSession(sessionId: string): Promise<string | undefined> {
    if (sending.has(sessionId) || !agents.promptable(sessionId)) return
    const head = selectHead.get(sessionId) as QueuedPrompt | undefined
    if (!head) return
    sending.add(sessionId)
    try {
      await agents.writePrompt(sessionId, pastedPrompt(head.body))
      db.prepare('DELETE FROM agent_prompt_queue WHERE id = ?').run(head.id)
      notify()
    } catch (error) {
      const message = (error as Error).message
      notify(message)
      return message
    } finally {
      sending.delete(sessionId)
    }
  }

  // Un prompt par session et par appel : le suivant attend la fin du tour suivant (événement « fini »).
  async function flush(): Promise<Map<string, string>> {
    const errors = new Map<string, string>()
    for (const sessionId of new Set(list().map((item) => item.sessionId))) {
      const error = await flushSession(sessionId)
      if (error) errors.set(sessionId, error)
    }
    return errors
  }

  function refusal(sessionId: string): string | undefined {
    const state = agents.liveState(sessionId)
    if (!state) return NOT_RUNNING
    if (state === 'error') return IN_ERROR
  }

  async function sendMany(sessionIds: string[], body: string): Promise<PromptSendResult[]> {
    const added = new Map<string, number>()
    // Une session qui avait déjà un prompt en file l'envoie d'abord : une erreur d'envoi le concerne, pas le nouveau.
    const alreadyQueued = new Set(list().map((item) => item.sessionId))
    const results: PromptSendResult[] = []
    for (const sessionId of sessionIds) {
      const message = refusal(sessionId)
      if (message) results.push({ sessionId, status: 'refused', message })
      else {
        add(sessionId, body)
        added.set(sessionId, list().findLast((item) => item.sessionId === sessionId)!.id)
        results.push({ sessionId, status: 'queued' })
      }
    }
    const errors = await flush()
    return results.map((result) => {
      const id = added.get(result.sessionId)
      if (id === undefined) return result
      const error = errors.get(result.sessionId)
      if (error && !alreadyQueued.has(result.sessionId)) {
        remove(id)
        return { sessionId: result.sessionId, status: 'refused', message: error }
      }
      return list().some((item) => item.id === id) ? result : { sessionId: result.sessionId, status: 'sent' }
    })
  }

  return { list, add, update, remove, move, flush, sendMany }
}

import { useState } from 'react'
import type { AgentState, QueuedPrompt } from '../../../shared/ipc'

const blockedReason: Partial<Record<AgentState, string>> = {
  waiting: 'En pause : l’agent attend une réponse, rien n’est envoyé.',
  error: 'Bloquée : l’agent est en erreur, rien ne sera envoyé.',
}

function QueuedItem({ item, first, last, report }: {
  item: QueuedPrompt; first: boolean; last: boolean; report: (reason: unknown) => void
}) {
  const [body, setBody] = useState(item.body)
  const update = () => void window.wu.invoke('agentQueue:update', { id: item.id, body }).catch(report)
  const remove = () => void window.wu.invoke('agentQueue:remove', { id: item.id }).catch(report)
  const move = (direction: -1 | 1) => void window.wu.invoke('agentQueue:move', { id: item.id, direction }).catch(report)
  return (
    <li>
      <textarea aria-label="Prompt en file" value={body} rows={2} onChange={(event) => setBody(event.target.value)}
        onBlur={() => { if (body.trim() && body !== item.body) update() }} />
      <button type="button" aria-disabled={first} aria-label="Avancer ce prompt"
        onClick={() => { if (!first) move(-1) }}>↑</button>
      <button type="button" aria-disabled={last} aria-label="Reculer ce prompt"
        onClick={() => { if (!last) move(1) }}>↓</button>
      <button type="button" onClick={remove}>Retirer</button>
    </li>
  )
}

export function AgentPromptQueue({ sessionId, title, state, items, canQueue, draft }: {
  sessionId: string; title: string; state: AgentState; items: QueuedPrompt[]; canQueue: boolean; draft: string
}) {
  const [error, setError] = useState('')
  const report = (reason: unknown) => setError(String(reason))
  const mine = items.filter((item) => item.sessionId === sessionId)
  return (
    <section className="agent-prompt-queue" aria-label={`File de ${title}`}>
      <h4>Quand il a fini · {mine.length}</h4>
      {mine.length > 0 && blockedReason[state] && <p role="status">{blockedReason[state]}</p>}
      <ol>
        {mine.map((item, index) => (
          <QueuedItem key={`${item.id}-${item.body}`} item={item} first={index === 0} last={index === mine.length - 1} report={report} />
        ))}
      </ol>
      <button type="button" disabled={!canQueue || !draft.trim()}
        onClick={() => void window.wu.invoke('agentQueue:add', { sessionId, body: draft }).then(() => setError(''), report)}>
        Mettre le prompt en file pour {title}
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}

import { useState, useSyncExternalStore } from 'react'
import type { PromptSendResult } from '../../../shared/ipc'
import type { AgentInfo } from './agent-store'
import { promptDraft } from './prompt-draft'

const statusLabel: Record<PromptSendResult['status'], string> = {
  sent: 'envoyé', queued: 'en file : part à la fin de son tour', refused: 'refusé',
}

// Envoi d'un même prompt à plusieurs agents : le nombre est confirmé, chaque agent a son résultat.
export function PromptSendForm({ targets }: { targets: [string, AgentInfo][] }) {
  const draft = useSyncExternalStore(promptDraft.subscribe, promptDraft.get)
  const [confirming, setConfirming] = useState(false)
  const { sending, results, error } = useSyncExternalStore(promptDraft.subscribe, promptDraft.getBatch)
  const count = targets.length

  function send() {
    const titles = new Map(targets.map(([, info]) => [info.sessionId, info.title]))
    setConfirming(false)
    promptDraft.setBatch({ sending: true, results: [], error: '' })
    void window.wu.invoke('agentQueue:sendMany', {
      sessionIds: [...titles.keys()], expectedCount: count, body: draft.text,
    }).then((sent) => {
      if (promptDraft.get() === draft && sent.every(({ status }) => status !== 'refused')) promptDraft.set('')
      const results = sent.map((result) => ({ ...result, title: titles.get(result.sessionId) ?? result.sessionId }))
      promptDraft.setBatch({ sending: false, results })
    }, (reason: unknown) => promptDraft.setBatch({ sending: false, error: String(reason) }))
  }

  return (
    <section className="agent-prompt-send" aria-label="Envoyer un prompt">
      <label>
        Prompt
        <textarea value={draft.text} rows={4} onChange={(event) => {
          promptDraft.set(event.target.value)
          promptDraft.setBatch({ results: [] })
        }} />
      </label>
      {confirming ? (
        <p role="alertdialog" aria-label="Confirmer l’envoi">
          Envoyer ce prompt à {count} agent{count > 1 ? 's' : ''} ? Il part tout de suite aux agents qui ont fini
          et attend la fin de leur tour pour les autres.{' '}
          <button type="button" className="primary-action" onClick={send}>Confirmer l’envoi à {count}</button>{' '}
          <button type="button" onClick={() => setConfirming(false)}>Annuler</button>
        </p>
      ) : (
        <button type="button" disabled={sending || count === 0 || !draft.text.trim()} onClick={() => setConfirming(true)}>
          Envoyer aux agents cochés ({count})
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {results.length > 0 && (
        <ul aria-label="Résultat par agent">
          {results.map(({ sessionId, title, status, message }) => (
            <li key={sessionId}>{title} : {statusLabel[status]}{message ? ` — ${message}` : ''}</li>
          ))}
        </ul>
      )}
    </section>
  )
}

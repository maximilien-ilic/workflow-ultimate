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
  const sending = useSyncExternalStore(promptDraft.subscribe, promptDraft.isSending)
  const [results, setResults] = useState<PromptSendResult[]>([])
  const [error, setError] = useState('')
  const titles = new Map(targets.map(([, info]) => [info.sessionId, info.title]))
  const count = targets.length

  function send() {
    setConfirming(false)
    promptDraft.setSending(true)
    setError('')
    void window.wu.invoke('agentQueue:sendMany', {
      sessionIds: targets.map(([, info]) => info.sessionId), expectedCount: count, body: draft.text,
    }).then((sent) => {
      setResults(sent)
      if (promptDraft.get() === draft && sent.every(({ status }) => status !== 'refused')) promptDraft.set('')
    }, (reason: unknown) => setError(String(reason))).finally(() => promptDraft.setSending(false))
  }

  return (
    <section className="agent-prompt-send" aria-label="Envoyer un prompt">
      <label>
        Prompt
        <textarea value={draft.text} rows={4} onChange={(event) => { promptDraft.set(event.target.value); setResults([]) }} />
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
          {results.map(({ sessionId, status, message }) => (
            <li key={sessionId}>{titles.get(sessionId) ?? sessionId} : {statusLabel[status]}{message ? ` — ${message}` : ''}</li>
          ))}
        </ul>
      )}
    </section>
  )
}

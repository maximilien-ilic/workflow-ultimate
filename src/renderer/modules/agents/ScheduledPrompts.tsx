import { useState, type SubmitEvent } from 'react'
import type { ScheduledPrompt } from '../../../shared/schedule'
import { maxAgentPromptLength } from '../../../shared/ipc'
import type { AgentInfo } from './agent-store'
import { automationErrorMessage, formatTime, parseLocalDateTime, scheduledStateLabel } from './automation-format'

const SHOWN_ITEMS = 8

type Props = {
  scheduled: ScheduledPrompt[]
  sessions: [string, AgentInfo][]
  onAdd: (sessionId: string, prompt: string, runAt: number) => Promise<void>
  onCancel: (id: number) => void
}

export function ScheduledPrompts({ scheduled, sessions, onAdd, onCancel }: Props) {
  const [draft, setDraft] = useState({ sessionId: '', when: '', prompt: '' })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const { sessionId, when, prompt } = draft
  const target = sessions.find(([, info]) => info.sessionId === sessionId)?.[1].sessionId ?? sessions[0]?.[1].sessionId
  const runAt = parseLocalDateTime(when)
  const titles = new Map(sessions.map(([, info]) => [info.sessionId, info.title]))
  const items = scheduled.filter(({ kind }) => kind === 'prompt').slice(0, SHOWN_ITEMS)

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting || !target || Number.isNaN(runAt) || !prompt.trim()) return
    setSubmitting(true)
    setError('')
    try {
      await onAdd(target, prompt, runAt)
      setDraft((current) => current === draft ? { ...current, prompt: '' } : current)
    } catch (cause) {
      setError(automationErrorMessage(cause))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section aria-labelledby="home-scheduled">
      <h3 id="home-scheduled">Prompts programmés</h3>
      <p className="home-empty">Envoyés seulement si l’appli est ouverte à l’heure prévue ; une heure manquée est signalée, pas rattrapée.</p>
      {sessions.length > 0 && (
        <form className="automation-form" onSubmit={(event) => void submit(event)}>
          <label>Agent
            <select value={target} onChange={(event) => setDraft({ ...draft, sessionId: event.target.value })}>
              {sessions.map(([terminalId, info]) => <option key={terminalId} value={info.sessionId}>{info.title}</option>)}
            </select>
          </label>
          <label>Heure
            <input type="datetime-local" value={when} onChange={(event) => setDraft({ ...draft, when: event.target.value })} required />
          </label>
          <label>Prompt
            <textarea value={prompt} maxLength={maxAgentPromptLength} rows={2} onChange={(event) => setDraft({ ...draft, prompt: event.target.value })} required />
          </label>
          <button type="submit" className="primary-action" disabled={submitting}>Programmer</button>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
      {items.length > 0 && (
        <ul>
          {items.map((item) => (
            <li key={item.id} className="automation-item" role={item.state === 'missed' || item.state === 'failed' ? 'alert' : undefined}>
              <strong>{scheduledStateLabel[item.state]}</strong>
              <span>{titles.get(item.sessionId) ?? 'Session fermée'} · {formatTime(item.runAt)} · {item.prompt}</span>
              {item.detail && <em>{item.detail}</em>}
              {item.state === 'pending' && <button type="button" onClick={() => onCancel(item.id)}>Annuler</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

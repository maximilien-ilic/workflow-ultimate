import { useState, type SubmitEvent } from 'react'
import type { ScheduledPrompt } from '../../../shared/schedule'
import { maxAgentPromptLength } from '../../../shared/ipc'
import type { AgentInfo } from './agent-store'
import { commandRegistry } from '../palette/commands'
import { automationErrorMessage, executionLabel, formatTime, isRunning, parseLocalDateTime } from './automation-format'
import { historyCommand } from './ScheduleHistory'

const SHOWN_ITEMS = 8

type Props = {
  scheduled: ScheduledPrompt[]
  sessions: [string, AgentInfo][]
  onAdd: (sessionId: string, prompt: string, runAt: number) => Promise<void>
  onCancel: (id: number) => void
  onInterrupt: (id: number) => void
}

export function ScheduledPrompts({ scheduled, sessions, onAdd, onCancel, onInterrupt }: Props) {
  // null autorise le choix initial ; une chaîne vide exige une nouvelle sélection.
  const [draft, setDraft] = useState<{ sessionId: string | null; when: string; prompt: string }>({
    sessionId: null, when: '', prompt: '',
  })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const { sessionId, when, prompt } = draft
  const available = sessions.filter(([, info]) => !info.exited)
  const target = sessionId === null
    ? available[0]?.[1].sessionId
    : available.find(([, info]) => info.sessionId === sessionId)?.[1].sessionId
  if (sessionId && !target) setDraft({ ...draft, sessionId: '' })
  const runAt = parseLocalDateTime(when)
  const titles = new Map(sessions.map(([, info]) => [info.sessionId, info.title]))
  const prompts = scheduled.filter(({ kind }) => kind === 'prompt')
  // En attente ou en cours : toujours affichés, pour pouvoir les annuler ou les interrompre.
  const active = (item: ScheduledPrompt) => item.state === 'pending' || isRunning(item)
  // Le plafond ne vaut que pour les résultats terminés : il ne dépend pas du nombre d'envois en attente.
  const results = prompts.filter((item) => !active(item))
    .sort((a, b) => Number(b.state === 'missed') - Number(a.state === 'missed'))
  const items = [
    ...prompts.filter(active),
    ...results.slice(0, SHOWN_ITEMS),
  ]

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
      <button type="button" onClick={() => commandRegistry.getCommands().find(({ id }) => id === historyCommand)?.run()}>Historique</button>
      <p className="home-empty">Envoyés seulement si l’appli est ouverte à l’heure prévue ; une heure manquée est signalée, pas rattrapée.</p>
      {(available.length > 0 || sessionId !== null) && (
        <form className="automation-form" onSubmit={(event) => void submit(event)}>
          <label>Agent
            <select value={target ?? ''} onChange={(event) => setDraft({ ...draft, sessionId: event.target.value })} required>
              {!target && <option value="" disabled>Session indisponible. Choisissez un agent.</option>}
              {available.map(([terminalId, info]) => <option key={terminalId} value={info.sessionId}>{info.title}</option>)}
            </select>
          </label>
          <label>Heure
            <input type="datetime-local" value={when} onChange={(event) => setDraft({ ...draft, when: event.target.value })} required />
          </label>
          <label>Prompt
            <textarea value={prompt} maxLength={maxAgentPromptLength} rows={2} onChange={(event) => setDraft({ ...draft, prompt: event.target.value })} required />
          </label>
          <button type="submit" className="primary-action" disabled={submitting || !target}>Programmer</button>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
      {items.length > 0 && (
        <ul>
          {items.map((item) => (
            <li key={item.id} className="automation-item" role={item.state === 'missed' || item.state === 'failed' ? 'alert' : undefined}>
              <strong>{executionLabel(item)}</strong>
              <span>{titles.get(item.sessionId) ?? 'Session fermée'} · {formatTime(item.runAt)} · {item.prompt}</span>
              {item.detail && <em>{item.detail}</em>}
              {item.state === 'pending' && <button type="button" onClick={() => onCancel(item.id)}>Annuler</button>}
              {isRunning(item) && <button type="button" onClick={() => onInterrupt(item.id)}>Interrompre</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

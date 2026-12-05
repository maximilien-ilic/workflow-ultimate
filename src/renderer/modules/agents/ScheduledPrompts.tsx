import { useState } from 'react'
import type { ScheduledPrompt } from '../../../shared/schedule'
import { maxAgentPromptLength } from '../../../shared/ipc'
import type { AgentInfo } from './agent-store'
import { formatTime, parseLocalDateTime, scheduledStateLabel } from './automation-format'

const SHOWN_ITEMS = 8

type Props = {
  scheduled: ScheduledPrompt[]
  sessions: [string, AgentInfo][]
  onAdd: (sessionId: string, prompt: string, runAt: number) => void
  onCancel: (id: number) => void
}

export function ScheduledPrompts({ scheduled, sessions, onAdd, onCancel }: Props) {
  // null autorise le choix initial ; une chaîne vide exige une nouvelle sélection.
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [when, setWhen] = useState('')
  const [prompt, setPrompt] = useState('')
  const available = sessions.filter(([, info]) => !info.exited)
  const target = sessionId === null
    ? available[0]?.[1].sessionId
    : available.find(([, info]) => info.sessionId === sessionId)?.[1].sessionId
  if (sessionId && !target) setSessionId('')
  const runAt = parseLocalDateTime(when)
  const titles = new Map(sessions.map(([, info]) => [info.sessionId, info.title]))
  const items = scheduled.filter(({ kind }) => kind === 'prompt').slice(0, SHOWN_ITEMS)

  return (
    <section aria-labelledby="home-scheduled">
      <h3 id="home-scheduled">Prompts programmés</h3>
      <p className="home-empty">Envoyés seulement si l’appli est ouverte à l’heure prévue ; une heure manquée est signalée, pas rattrapée.</p>
      {(available.length > 0 || sessionId !== null) && (
        <form className="automation-form" onSubmit={(event) => {
          event.preventDefault()
          if (!target || Number.isNaN(runAt) || !prompt.trim()) return
          onAdd(target, prompt, runAt)
          setPrompt('')
        }}>
          <label>Agent
            <select value={target ?? ''} onChange={(event) => setSessionId(event.target.value)} required>
              {!target && <option value="" disabled>Session indisponible. Choisissez un agent.</option>}
              {available.map(([terminalId, info]) => <option key={terminalId} value={info.sessionId}>{info.title}</option>)}
            </select>
          </label>
          <label>Heure
            <input type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} required />
          </label>
          <label>Prompt
            <textarea value={prompt} maxLength={maxAgentPromptLength} rows={2} onChange={(event) => setPrompt(event.target.value)} required />
          </label>
          <button type="submit" className="primary-action" disabled={!target}>Programmer</button>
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

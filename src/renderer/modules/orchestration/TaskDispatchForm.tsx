import { useRef, useState, type FormEvent } from 'react'
import { agentLabel } from '../../../shared/agent-label'
import type { AgentSession } from '../../../shared/ipc'

export type SendTask = (agent: AgentSession['agent']) => Promise<boolean>

export function TaskDispatchForm({ send, label = 'Envoyer à un agent', submitLabel = 'Envoyer' }: {
  send: SendTask; label?: string; submitLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const inFlight = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    const value = new FormData(event.currentTarget).get('agent')
    if (value !== 'claude-code' && value !== 'codex') return
    inFlight.current = true
    setSending(true)
    try {
      if (await send(value)) setOpen(false)
    } finally {
      inFlight.current = false
      setSending(false)
    }
  }

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)}>
        {label}
      </button>
    )
  return (
    <form className="task-dispatch-form" onSubmit={(event) => void submit(event)}>
      <label>
        Agent
        <select name="agent" autoFocus disabled={sending}>
          <option value="claude-code">{agentLabel['claude-code']}</option>
          <option value="codex">{agentLabel.codex}</option>
        </select>
      </label>
      <button type="submit" disabled={sending}>
        {sending ? 'Envoi…' : submitLabel}
      </button>
      <button type="button" disabled={sending} onClick={() => setOpen(false)}>
        Annuler l’envoi
      </button>
    </form>
  )
}

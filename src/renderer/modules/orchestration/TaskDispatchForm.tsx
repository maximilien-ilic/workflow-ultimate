import { useRef, useState, type FormEvent } from 'react'
import { agentLabel } from '../../../shared/agent-label'
import type { AgentSession, Task } from '../../../shared/ipc'
import type { LaunchChoice } from '../../../shared/model-routing'
import { ModelChoicePanel } from '../prompts/ModelChoicePanel'

export type SendTask = (agent: AgentSession['agent'], choice?: LaunchChoice) => Promise<boolean>

type DispatchKind = 'agent' | 'recipe' | 'worker'
const labels: Record<DispatchKind, { open: string; submit: string }> = {
  agent: { open: 'Envoyer à un agent', submit: 'Envoyer' },
  recipe: { open: 'Lancer la recette', submit: 'Lancer' },
  worker: { open: 'Démarrer un worker', submit: 'Démarrer' },
}

// La recette et le worker lancent l'agent avec ses réglages par défaut, sans choix de modèle.
export function TaskDispatchForm({ task, send, kind = 'agent' }: {
  task: Pick<Task, 'title' | 'body' | 'labels'>; send: SendTask; kind?: DispatchKind
}) {
  const [open, setOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [agent, setAgent] = useState<AgentSession['agent']>('claude-code')
  const [choice, setChoice] = useState<LaunchChoice>()
  const inFlight = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    inFlight.current = true
    setSending(true)
    try {
      if (await send(agent, choice)) setOpen(false)
    } finally {
      inFlight.current = false
      setSending(false)
    }
  }

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)}>
        {labels[kind].open}
      </button>
    )
  return (
    <form className="task-dispatch-form" onSubmit={(event) => void submit(event)}>
      <label>
        Agent
        <select name="agent" autoFocus disabled={sending} value={agent}
          onChange={(event) => setAgent(event.target.value === 'codex' ? 'codex' : 'claude-code')}>
          <option value="claude-code">{agentLabel['claude-code']}</option>
          <option value="codex">{agentLabel.codex}</option>
        </select>
      </label>
      {kind === 'agent' && (
        <ModelChoicePanel agent={agent} text={`${task.title}\n${task.body}`} labels={task.labels}
          onAgentChange={setAgent} onChange={setChoice} />
      )}
      <button type="submit" disabled={sending}>
        {sending ? 'Envoi…' : labels[kind].submit}
      </button>
      <button type="button" disabled={sending} onClick={() => setOpen(false)}>
        Annuler l’envoi
      </button>
    </form>
  )
}

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { agentLabel } from '../../../shared/agent-label'
import { MAX_PLAN_GOAL_LENGTH, type AgentSession, type PlannedTask, type Task } from '../../../shared/ipc'
import type { LaunchChoice } from '../../../shared/model-routing'
import { taskSizeLabel } from '../../../shared/task-size'
import { ModelChoicePanel } from '../prompts/ModelChoicePanel'

// Un plan reste ici, modifiable, jusqu'à la validation : rien n'entre dans « À faire » avant.
export function TaskPlanner({ projectId, onAdded }: { projectId: string; onAdded: (tasks: Task[]) => void }) {
  const [open, setOpen] = useState(false)
  const [goal, setGoal] = useState('')
  const [agent, setAgent] = useState<AgentSession['agent']>('claude-code')
  const [choice, setChoice] = useState<LaunchChoice>()
  const [plan, setPlan] = useState<PlannedTask[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const section = useRef<HTMLElement>(null)
  const openButton = useRef<HTMLButtonElement>(null)
  const focusAfterRender = useRef<'title' | 'open' | undefined>(undefined)

  // Le focus ne bouge qu'une fois le nouvel écran rendu : le contrôle actif vient d'être démonté.
  useEffect(() => {
    const target = focusAfterRender.current
    focusAfterRender.current = undefined
    if (target === 'title') section.current?.querySelector<HTMLElement>('ul input')?.focus()
    if (target === 'open') openButton.current?.focus()
  }, [plan, open])

  // Une réponse tardive ne reprend pas le focus si l'utilisateur est parti ailleurs.
  const userStillHere = () => {
    const active = document.activeElement
    return !active || active === document.body || !!section.current?.contains(active)
  }
  const focusIfStillHere = (target: 'title' | 'open') => {
    if (userStillHere()) focusAfterRender.current = target
  }
  const close = () => {
    focusAfterRender.current = 'open'
    setPlan(null)
    setOpen(false)
  }

  async function run(work: () => Promise<void>) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (reason) {
      setError(String(reason))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const submitGoal = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      const proposed = await window.wu.invoke('tasks:plan', { projectId, goal, agent, ...choice })
      focusIfStillHere('title')
      setPlan(proposed)
    })
  }
  const validate = () => void run(async () => {
    if (!plan) return
    const added = await window.wu.invoke('tasks:addPlanned', { projectId, tasks: plan })
    focusIfStillHere('open')
    onAdded(added)
    setPlan(null)
    setGoal('')
    setOpen(false)
  })
  const edit = (index: number, change: Partial<PlannedTask>) =>
    setPlan((current) => current && current.map((task, i) => (i === index ? { ...task, ...change } : task)))
  const remove = (index: number) => setPlan((current) => current && current.filter((_, i) => i !== index))

  if (!open) return <button ref={openButton} type="button" onClick={() => setOpen(true)}>Découper un objectif</button>
  return (
    <section ref={section} className="task-planner" aria-label="Découper un objectif">
      {!plan && (
        <form className="task-dispatch-form" onSubmit={submitGoal}>
          <label>
            Objectif
            <textarea autoFocus required value={goal} maxLength={MAX_PLAN_GOAL_LENGTH} readOnly={busy}
              onChange={(event) => setGoal(event.target.value)} />
          </label>
          <label>
            Agent
            <select value={agent} disabled={busy} onChange={(event) => setAgent(event.target.value === 'codex' ? 'codex' : 'claude-code')}>
              <option value="claude-code">{agentLabel['claude-code']}</option>
              <option value="codex">{agentLabel.codex}</option>
            </select>
          </label>
          <ModelChoicePanel agent={agent} text={goal} onAgentChange={setAgent} onChange={setChoice} />
          <button className="primary-action" type="submit" disabled={busy}>{busy ? 'Découpage…' : 'Découper'}</button>
          <button type="button" disabled={busy} onClick={close}>Annuler</button>
        </form>
      )}
      {plan && (
        <>
          <ul aria-label="Tâches proposées">
            {plan.map((task, index) => (
              // L'index sert de clé : la liste ne se réordonne pas, une tâche retirée remonte les suivantes avec leur état.
              <li key={index} className="task-edit-form">
                <input aria-label={`Titre de la tâche proposée ${index + 1}`} value={task.title} required
                  onChange={(event) => edit(index, { title: event.target.value })} />
                <textarea aria-label={`Description de la tâche proposée ${index + 1}`} value={task.body}
                  onChange={(event) => edit(index, { body: event.target.value })} />
                <span>Taille estimée : {taskSizeLabel[task.size]}</span>
                <button type="button" aria-label={`Retirer « ${task.title} »`} onClick={() => remove(index)}>Retirer</button>
              </li>
            ))}
          </ul>
          <button className="primary-action" type="button" disabled={busy || plan.length === 0 || plan.some(({ title }) => !title.trim())}
            onClick={validate}>
            Ajouter à « À faire » ({plan.length})
          </button>
          <button type="button" disabled={busy} onClick={() => setPlan(null)}>Refaire le découpage</button>
          <button type="button" disabled={busy} onClick={close}>Abandonner</button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}

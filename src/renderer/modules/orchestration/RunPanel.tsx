import { useEffect, useState, type FormEvent } from 'react'
import { maxRunMessageLength, maxRunTitleLength, type Run, type RunMessage, type Task, type Worker } from '../../../shared/ipc'

const statusLabels: Record<RunMessage['status'], string> = {
  pending: 'en attente', answered: 'répondue', escalated: 'escaladée',
}
type Act = (request: Promise<Run[]>) => Promise<boolean>

// Relit les runs du projet à chaque question, réponse ou escalade poussée par le main.
export function useRuns(projectId: string | undefined, active: boolean) {
  const [runs, setRuns] = useState<Run[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    if (!active || !projectId) return
    let current = true
    const read = () => void window.wu.invoke('runs:list', { projectId }).then(
      (list) => { if (current) setRuns(list) },
      (reason: unknown) => { if (current) setError(String(reason)) },
    )
    read()
    const stop = window.wu.onRunsChanged((changed) => { if (changed === projectId) read() })
    return () => { current = false; stop() }
  }, [active, projectId])
  return { runs, error, setRuns, setError }
}

function workerName(workerId: number | null, workers: Worker[], tasks: Task[]): string {
  if (workerId === null) return 'vous'
  const taskId = workers.find(({ id }) => id === workerId)?.taskId
  const title = tasks.find(({ id }) => id === taskId)?.title
  return title ? `worker ${workerId} (${title})` : `worker ${workerId}`
}

function NewRun({ projectId, free, name, act }: {
  projectId: string; free: Worker[]; name: (id: number) => string; act: Act
}) {
  const [title, setTitle] = useState('')
  const [chosen, setChosen] = useState<number[]>([])
  const toggle = (id: number) => setChosen((ids) => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]))
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void act(window.wu.invoke('runs:create', { projectId, title, workerIds: chosen })).then((done) => {
      if (!done) return
      setTitle('')
      setChosen([])
    })
  }
  return (
    <form aria-label="Nouveau run" onSubmit={submit}>
      <label>Titre du run <input value={title} maxLength={maxRunTitleLength} onChange={(event) => setTitle(event.target.value)} /></label>
      <fieldset>
        <legend>Workers du run</legend>
        {free.map(({ id }) => (
          <label key={id}><input type="checkbox" checked={chosen.includes(id)} onChange={() => toggle(id)} /> {name(id)}</label>
        ))}
      </fieldset>
      <button type="submit" disabled={!title.trim() || chosen.length === 0}>Créer le run</button>
    </form>
  )
}

function Reply({ messageId, act }: { messageId: number; act: Act }) {
  const [answer, setAnswer] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    // La saisie reste en cas de refus.
    void act(window.wu.invoke('runs:reply', { messageId, answer })).then((done) => { if (done) setAnswer('') })
  }
  return (
    <form onSubmit={submit}>
      <label>Réponse à la question n°{messageId}
        <textarea value={answer} maxLength={maxRunMessageLength} onChange={(event) => setAnswer(event.target.value)} />
      </label>
      <button type="submit" disabled={!answer.trim()}>Répondre</button>
    </form>
  )
}

function History({ messages, name, act }: { messages: RunMessage[]; name: (id: number | null) => string; act: Act }) {
  if (messages.length === 0) return <p>Aucune question.</p>
  return (
    <ol aria-label="Questions du run">
      {messages.map((message) => (
        <li key={message.id} data-status={message.status}>
          n°{message.id} · {name(message.fromWorkerId)} → {name(message.toWorkerId)} · {statusLabels[message.status]}
          <p>{message.question}</p>
          {message.answer !== null && (
            <p>Réponse de {message.answeredBy === 'human' ? 'vous' : name(message.toWorkerId)} : {message.answer}</p>
          )}
          {message.undelivered && <p role="status">Réponse enregistrée mais non livrée : le worker est arrêté.</p>}
          {message.status !== 'answered' && (message.toWorkerId === null || message.status === 'escalated') && (
            <Reply messageId={message.id} act={act} />
          )}
        </li>
      ))}
    </ol>
  )
}

export function RunPanel({ projectId, runs, workers, tasks, setRuns, setError }: {
  projectId: string | undefined; runs: Run[]; workers: Worker[]; tasks: Task[]
  setRuns: (runs: Run[]) => void; setError: (message: string) => void
}) {
  const grouped = new Set(runs.flatMap(({ workerIds }) => workerIds))
  const free = workers.filter(({ id }) => !grouped.has(id))
  if (!projectId || (runs.length === 0 && free.length === 0)) return null
  const name = (id: number | null) => workerName(id, workers, tasks)
  const act: Act = (request) => request.then(
    (list) => { setRuns(list); setError(''); return true },
    (reason: unknown) => { setError(String(reason)); return false },
  )
  return (
    <section className="recipe-panel" aria-label="Runs">
      <h3>Runs</h3>
      <ul>
        {runs.map((run) => (
          <li key={run.id}>
            <strong>{run.title}</strong> · {run.workerIds.map(name).join(', ')}
            <History messages={run.messages} name={name} act={act} />
          </li>
        ))}
      </ul>
      {free.length > 0 && <NewRun projectId={projectId} free={free} name={name} act={act} />}
    </section>
  )
}

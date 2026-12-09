import { useEffect, useState } from 'react'
import type { Task, Worker, WorkerStatus } from '../../../shared/ipc'

const statusLabels: Record<WorkerStatus, string> = {
  running: 'en cours', stopped: 'arrêté', failed: 'en échec', done: 'terminé',
}

// La liste se relit à chaque changement d'état d'un agent : l'état d'un essai suit celui de sa session.
export function useWorkers(projectId: string | undefined, active: boolean) {
  const [workers, setWorkers] = useState<Worker[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    if (!active || !projectId) return
    let current = true
    const read = () => void window.wu.invoke('workers:list', { projectId }).then(
      (list) => { if (current) setWorkers(list) },
      (reason: unknown) => { if (current) setError(String(reason)) },
    )
    read()
    const stopEvents = window.wu.onAgentEvent((event) => { if (event.type !== 'activity') read() })
    const stopStarted = window.wu.onTaskAgentStarted(read)
    return () => { current = false; stopEvents(); stopStarted() }
  }, [active, projectId])
  return { workers, error, setWorkers, setError }
}

function AttemptOutput({ attemptId, onError }: { attemptId: number; onError: (message: string) => void }) {
  const [output, setOutput] = useState<string | null>(null)
  const read = () => void window.wu.invoke('workers:output', { attemptId })
    .then(setOutput, (reason: unknown) => onError(String(reason)))
  return (
    <>
      <button type="button" onClick={read}>Lire la sortie</button>
      {output !== null && <pre aria-label="Sortie de l’essai">{output || '(aucune sortie)'}</pre>}
    </>
  )
}

export function WorkerPanel({ workers, tasks, setWorkers, setError }: {
  workers: Worker[]; tasks: Task[]; setWorkers: (workers: Worker[]) => void; setError: (message: string) => void
}) {
  if (workers.length === 0) return null
  const act = (request: Promise<Worker[]>) => void request.then(setWorkers, (reason: unknown) => setError(String(reason)))
  return (
    <section className="recipe-panel" aria-label="Workers">
      <h3>Workers</h3>
      <ul>
        {workers.map((worker) => (
          <li key={worker.id} data-status={worker.status}>
            <strong>{tasks.find(({ id }) => id === worker.taskId)?.title ?? `Tâche ${worker.taskId}`}</strong>
            {' '}· {statusLabels[worker.status]} · {worker.branch}
            <ol aria-label="Essais du worker">
              {worker.attempts.map((attempt, index) => (
                <li key={attempt.id}>
                  Essai {index + 1} : {statusLabels[attempt.status]}
                  <AttemptOutput attemptId={attempt.id} onError={setError} />
                </li>
              ))}
            </ol>
            {worker.open || worker.status === 'running' ? (
              <button type="button" onClick={() => act(window.wu.invoke('workers:stop', { id: worker.id }))}>Arrêter le worker</button>
            ) : (
              <button type="button" onClick={() => act(window.wu.invoke('workers:retry', { id: worker.id }))}>Relancer le worker</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

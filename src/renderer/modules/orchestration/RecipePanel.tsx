import { useEffect, useState } from 'react'
import { recipeSteps, type RecipeRun, type RecipeStep, type Task } from '../../../shared/ipc'

const stepLabels: Record<RecipeStep, string> = {
  worktree: 'Worktree', agent: 'Agent', tests: 'Tests', pr: 'Pull request',
}
const statusLabels: Record<RecipeRun['status'], string> = {
  running: 'en cours', stopped: 'arrêtée', failed: 'en échec', done: 'terminée',
}

// Un état par étape : les précédentes sont faites, la courante porte l'état de la recette, les suivantes attendent.
function stepMark(run: RecipeRun, step: RecipeStep): string {
  const index = recipeSteps.indexOf(step)
  const current = recipeSteps.indexOf(run.step)
  if (index < current || (index === current && run.status === 'done')) return '✓ faite'
  if (index > current) return '○ à venir'
  return run.status === 'running' ? '● en cours' : run.status === 'failed' ? '✕ en échec' : '❚❚ arrêtée'
}

export function useRecipes(projectId: string | undefined, active: boolean) {
  const [runs, setRuns] = useState<RecipeRun[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    if (!active || !projectId) return
    let current = true
    const read = () => void window.wu.invoke('recipes:list', { projectId }).then(
      (list) => { if (current) setRuns(list) },
      (reason: unknown) => { if (current) setError(String(reason)) },
    )
    read()
    const stop = window.wu.onOrchestrationChanged((change) => { if (change.topic === 'recipes') read() })
    return () => { current = false; stop() }
  }, [active, projectId])
  return { runs, error, setRuns, setError }
}

export function RecipePanel({ runs, tasks, setRuns, setError }: {
  runs: RecipeRun[]; tasks: Task[]; setRuns: (runs: RecipeRun[]) => void; setError: (message: string) => void
}) {
  if (runs.length === 0) return null
  const act = (request: Promise<RecipeRun[]>) => void request.then(setRuns, (reason: unknown) => setError(String(reason)))
  return (
    <section className="recipe-panel" aria-label="Recettes">
      <h3>Recettes</h3>
      <ul>
        {runs.map((run) => (
          <li key={run.id} data-status={run.status}>
            <strong>{tasks.find(({ id }) => id === run.taskId)?.title ?? `Tâche ${run.taskId}`}</strong>
            {' '}· {statusLabels[run.status]}
            <ol aria-label="Étapes de la recette">
              {recipeSteps.map((step) => <li key={step}>{stepLabels[step]} : {stepMark(run, step)}</li>)}
            </ol>
            {run.detail && <pre role="status">{run.detail}</pre>}
            {run.prUrl && (
              <a href={run.prUrl} onClick={(event) => {
                event.preventDefault()
                void window.wu.invoke('shell:openUrl', { url: run.prUrl! }).catch((reason: unknown) => setError(String(reason)))
              }}>Ouvrir la PR (à relire et fusionner vous-même)</a>
            )}
            {run.status === 'running' && (
              <button type="button" onClick={() => act(window.wu.invoke('recipes:stop', { id: run.id }))}>Arrêter la recette</button>
            )}
            {(run.status === 'stopped' || run.status === 'failed') && (
              <button type="button" onClick={() => act(window.wu.invoke('recipes:resume', { id: run.id }))}>Reprendre la recette</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

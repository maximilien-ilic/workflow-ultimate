import { useEffect, useState } from 'react'
import type { DecisionGate } from '../../../shared/ipc'

// Relit les portes ouvertes, de tous les projets, à chaque ouverture ou décision poussée par le main.
export function useGates(active = true) {
  const [gates, setGates] = useState<DecisionGate[]>([])
  const [error, setError] = useState('')
  const [deciding, setDeciding] = useState(false)
  useEffect(() => {
    if (!active) return
    let current = true
    const read = () => void window.wu.invoke('gates:list', {}).then(
      (list) => { if (current) setGates(list) },
      (reason: unknown) => { if (current) setError(String(reason)) },
    )
    read()
    const stop = window.wu.onGatesChanged(read)
    return () => { current = false; stop() }
  }, [active])
  const decide = (id: number, option: number) => {
    setDeciding(true)
    void window.wu.invoke('gates:decide', { id, option })
      .then((list) => { setGates(list); setError('') }, (reason: unknown) => setError(String(reason)))
      .finally(() => setDeciding(false))
  }
  return { gates, error, deciding, decide }
}

// Seul l'humain tranche : chaque option est un bouton, le choix part à l'agent par sa file de prompts.
export function DecisionGates({ gates, error, deciding, decide, showProject }: ReturnType<typeof useGates> & {
  showProject: boolean
}) {
  if (gates.length === 0 && !error) return null
  return (
    <section className="recipe-panel" aria-label="Décisions en attente">
      <h3>Décisions en attente</h3>
      {error && <p role="alert">{error}</p>}
      <ul>
        {gates.map((gate) => (
          <li key={gate.id}>
            <strong>{showProject && `${gate.projectName} · `}Tâche « {gate.taskTitle} » bloquée</strong>
            <p>{gate.question}</p>
            {gate.reason && <p role="status">Choix non remis à l’agent : {gate.reason} Choisissez à nouveau pour le remettre au dernier essai.</p>}
            <div role="group" aria-label={`Choix pour la décision n°${gate.id}`}>
              {gate.options.map((option, index) => (
                <button key={index} type="button" disabled={deciding} onClick={() => decide(gate.id, index)}>{option}</button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

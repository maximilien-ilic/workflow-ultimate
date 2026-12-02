import { routeFor, toLaunchChoice, type LaunchChoice, type RoutedAgent } from '../../../shared/model-routing'
import { taskSizeLabel, taskSizes, type TaskSize } from '../../../shared/task-size'

export type LaunchSize = TaskSize | ''

// Pour les lancements sans prompt (menu) : le modèle est résolu au lancement pour l'agent choisi,
// avec les réglages enregistrés. Sans taille, le CLI garde son modèle habituel.
export async function resolveLaunchChoice(agent: RoutedAgent, size: LaunchSize): Promise<LaunchChoice | undefined> {
  if (!size) return undefined
  const [routing, models] = await Promise.all([
    window.wu.invoke('prompts:routing', {}),
    agent === 'codex' ? window.wu.invoke('prompts:models', {}) : [],
  ])
  return toLaunchChoice(routeFor(agent, size, routing.routes, models), size)
}

export function LaunchSizeSelect({ value, onChange, disabled }: {
  value: LaunchSize
  onChange: (size: LaunchSize) => void
  disabled?: boolean
}) {
  return (
    <label>
      Taille de la tâche
      <select value={value} disabled={disabled}
        onChange={(event) => onChange(taskSizes.find((size) => size === event.target.value) ?? '')}>
        <option value="">Modèle habituel du CLI</option>
        {taskSizes.map((size) => <option key={size} value={size}>{taskSizeLabel[size]}</option>)}
      </select>
    </label>
  )
}

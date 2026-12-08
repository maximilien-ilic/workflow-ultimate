import { useEffect, useState } from 'react'
import { agentLabel } from '../../../shared/agent-label'
import {
  claudeModels, creditLevels, creditSuggestion, effectiveCredits, efforts, routeFor, staleModel, toLaunchChoice,
  type CreditLevel, type Credits, type Effort, type LaunchChoice, type ModelChoice, type RoutedAgent,
} from '../../../shared/model-routing'
import type { RoutePatch } from '../../../shared/routing-settings'
import { evaluateTask, taskSizeLabel, taskSizes, type TaskSize } from '../../../shared/task-size'
import './model-choice.css'
import { useRouting } from './use-routing'

const creditLabel: Record<CreditLevel, string> = { ok: 'suffisants', low: 'bas', out: 'épuisés' }
const sizeFlagId = 'model-choice-size'

function isTaskSize(value: string): value is TaskSize {
  return (taskSizes as readonly string[]).includes(value)
}

function routeChange(route: ModelChoice, edited?: Partial<ModelChoice>): RoutePatch {
  if (edited?.effort !== undefined && edited.model === undefined) {
    return { effort: route.effort, initialModel: route.model }
  }
  if (edited?.model !== undefined && edited.effort === undefined) {
    return { model: route.model, initialEffort: route.effort }
  }
  return route
}

function SizeBars({ size }: { size: TaskSize }) {
  return (
    <span className="model-choice-bars" aria-hidden="true">
      {taskSizes.map((candidate, index) => <i key={candidate} data-on={index <= taskSizes.indexOf(size) || undefined} />)}
    </span>
  )
}

// `text` absent : lancement sans prompt (menu), la taille est alors choisie à la main ou laissée au réglage du CLI.
export function ModelChoicePanel({ agent, text, labels, onAgentChange, onChange }: {
  agent: RoutedAgent
  text?: string
  labels?: readonly string[]
  onAgentChange?: (agent: RoutedAgent) => void
  onChange: (choice: LaunchChoice | undefined) => void
}) {
  const { models, routing, measured, save, error } = useRouting()
  const [chosenCredits, setChosenCredits] = useState<Credits>({})
  const [forced, setForced] = useState<TaskSize | null>(null)
  // Une modification manuelle ne vaut que pour l'agent et la taille où elle a été faite.
  const [edit, setEdit] = useState<{ key: string; changes: Partial<ModelChoice> } | null>(null)
  const evaluation = text === undefined ? null : evaluateTask({ text, labels })
  const size = forced ?? evaluation?.size
  const key = `${agent}:${size}`
  const edited = edit?.key === key ? edit.changes : undefined
  const route = size && { ...routeFor(agent, size, routing.routes, models), ...edited }
  const stale = size ? staleModel(agent, size, routing.routes, models) : null
  const model = route ? route.model : undefined
  const effort = route ? route.effort : undefined
  // La mesure prime sur une déclaration enregistrée ; le choix fait dans ce panneau prime sur les deux.
  const credits = effectiveCredits(routing.credits, measured, chosenCredits)
  const suggestion = size ? creditSuggestion(agent, size, credits) : null
  const modelNames = agent === 'codex' ? models.map(({ model }) => model) : [...claudeModels]
  if (route?.model && !modelNames.includes(route.model)) modelNames.push(route.model)

  useEffect(() => {
    onChange(size && effort ? toLaunchChoice({ model: model ?? null, effort }, size) : undefined)
  }, [onChange, size, model, effort])

  async function remember(size: TaskSize, route: ModelChoice) {
    const change = routeChange(route, edited)
    const saved = await save({ routes: { [agent]: { [size]: change } }, credits: {} })
    if (saved && edited) setEdit(current => current === edit ? null : current)
  }

  function applySuggestion() {
    if (!suggestion) return
    setForced(suggestion.size)
    if (suggestion.agent !== agent) onAgentChange?.(suggestion.agent)
  }

  return (
    <section className="model-choice" aria-label="Modèle et effort">
      <div className="model-choice-row">
        <b>{size ? `Tâche ${taskSizeLabel[size].toLowerCase()}` : 'Modèle du CLI'}</b>
        {size && <SizeBars size={size} />}
        <label htmlFor={sizeFlagId} className="model-choice-label">Taille de la tâche</label>
        <select id={sizeFlagId} value={forced ?? ''} onChange={(event) => setForced(isTaskSize(event.target.value) ? event.target.value : null)}>
          <option value="">{evaluation ? `Auto : ${taskSizeLabel[evaluation.size]}` : 'Réglage habituel du CLI'}</option>
          {taskSizes.map((candidate) => <option key={candidate} value={candidate}>{taskSizeLabel[candidate]}</option>)}
        </select>
      </div>
      {size && route && (
        <div className="model-choice-row">
          <label>
            Modèle
            <select value={route.model ?? ''} onChange={(event) => setEdit({ key, changes: { ...edited, model: event.target.value || null } })}>
              <option value="">Par défaut du CLI</option>
              {modelNames.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label>
            Effort
            <select value={route.effort} onChange={(event) => setEdit({ key, changes: { ...edited, effort: event.target.value as Effort } })}>
              {efforts.map((effort) => <option key={effort} value={effort}>{effort}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => void remember(size, route)}>
            Mémoriser pour {taskSizeLabel[size].toLowerCase()}
          </button>
        </div>
      )}
      {evaluation && (
        <p className="model-choice-note">
          {forced ? 'Choix manuel.' : `Pourquoi : ${evaluation.reasons.join(', ') || 'demande courte, sans risque repéré'}.`}
        </p>
      )}
      <div className="model-choice-row">
        <label>
          Crédits {agentLabel[agent]}
          <select value={credits[agent] ?? 'ok'}
            onChange={(event) => {
              const level = event.target.value as CreditLevel
              setChosenCredits((previous) => ({ ...previous, [agent]: level }))
              void save({ routes: {}, credits: { [agent]: level } })
            }}>
            {creditLevels.map((level) => <option key={level} value={level}>{creditLabel[level]}</option>)}
          </select>
        </label>
      </div>
      {stale && !edited && (
        <p className="model-choice-note" role="status">
          Le modèle mémorisé « {stale} » n’est pas confirmé par la liste de Codex : {route?.model ? `repli sur ${route.model}` : 'le CLI choisira son modèle'}.
        </p>
      )}
      {suggestion && (
        <p className="model-choice-note" role="status">
          {suggestion.reason}.{' '}
          <button type="button" onClick={applySuggestion}>Appliquer</button>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}

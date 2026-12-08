// Table de correspondance taille → modèle et effort, par agent. Fonctions pures, partagées par le main et le renderer.
import { agentLabel } from './agent-label'
import { creditLevel, type AgentCredits, type CreditLevel as MeasuredLevel } from './credits'
import { taskSizes, type TaskSize } from './task-size'

export type RoutedAgent = keyof typeof agentLabel
export const routedAgents = Object.keys(agentLabel) as RoutedAgent[]
export const efforts = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type Effort = (typeof efforts)[number]
export type ModelChoice = { model: string | null; effort: Effort }
// Modèle listé par `codex app-server` (méthode model/list).
export type CodexModel = { model: string; isDefault: boolean }
export type RouteOverrides = Partial<Record<RoutedAgent, Partial<Record<TaskSize, ModelChoice>>>>
export const creditLevels = ['ok', 'low', 'out'] as const
export type CreditLevel = (typeof creditLevels)[number]
export type Credits = Partial<Record<RoutedAgent, CreditLevel>>
const fromMeasured: Record<MeasuredLevel, CreditLevel> = { sufficient: 'ok', low: 'low', exhausted: 'out' }

// Niveau mesuré par l'appli, par agent ; absent quand la mesure est inconnue. Une déclaration de l'utilisateur prime.
export function measuredCredits(measured: readonly AgentCredits[]): Credits {
  const levels: Credits = {}
  for (const credits of measured)
    if (credits.status === 'known' && credits.windows.length) levels[credits.agent] = fromMeasured[creditLevel(credits.windows)]
  return levels
}

// Niveau effectif : le choix fait dans le panneau, sinon la mesure quand elle est connue, sinon la déclaration enregistrée.
// Une ancienne déclaration ne masque jamais une mesure ; la mesure ne remplace pas un choix explicite en cours.
export const effectiveCredits = (declared: Credits, measured: Credits, chosen: Credits): Credits =>
  ({ ...declared, ...measured, ...chosen })

export type CreditSuggestion = { agent: RoutedAgent; size: TaskSize; reason: string }

// Alias acceptés par `claude --model` (voir `claude --help`).
export const claudeModels = ['sonnet', 'opus', 'fable'] as const
const claudeRoutes: Record<TaskSize, ModelChoice> = {
  small: { model: 'sonnet', effort: 'low' },
  medium: { model: 'sonnet', effort: 'high' },
  large: { model: 'opus', effort: 'high' },
  critical: { model: 'opus', effort: 'xhigh' },
}
// Les noms Codex changent avec les versions : on route par famille (léger, courant, complexe), jamais par nom exact.
const codexRoutes: Record<TaskSize, { family: string; effort: Effort }> = {
  small: { family: 'luna', effort: 'medium' },
  medium: { family: 'sol', effort: 'medium' },
  large: { family: 'astra', effort: 'high' },
  critical: { family: 'astra', effort: 'xhigh' },
}

const byVersionDescending = (a: CodexModel, b: CodexModel) =>
  b.model.localeCompare(a.model, 'en', { numeric: true })

function codexModelFor(models: readonly CodexModel[], family: string): string | null {
  const sameFamily = models.filter(({ model }) => model.endsWith(`-${family}`)).sort(byVersionDescending)
  const fallback = models.find(({ isDefault }) => isDefault) ?? models[0]
  return (sameFamily[0] ?? fallback)?.model ?? null
}

export function defaultRoute(agent: RoutedAgent, size: TaskSize, codex: readonly CodexModel[]): ModelChoice {
  if (agent === 'claude-code') return claudeRoutes[size]
  const { family, effort } = codexRoutes[size]
  return { model: codexModelFor(codex, family), effort }
}

// Ce que le lancement envoie au main : le modèle est omis quand le CLI doit choisir le sien.
export type LaunchChoice = { model?: string; effort: Effort; size: TaskSize }

export function toLaunchChoice(route: ModelChoice, size: TaskSize): LaunchChoice {
  return { ...(route.model && { model: route.model }), effort: route.effort, size }
}

// Un modèle Codex mémorisé que le catalogue ne confirme pas : absent de la liste (changement de compte ou de
// catalogue), ou liste pas encore chargée ou indisponible. Dans les deux cas on ne l'envoie pas au CLI.
export function staleModel(
  agent: RoutedAgent,
  size: TaskSize,
  overrides: RouteOverrides | undefined,
  codex: readonly CodexModel[],
): string | null {
  const saved = overrides?.[agent]?.[size]?.model
  if (agent !== 'codex' || !saved) return null
  return codex.some(({ model }) => model === saved) ? null : saved
}

export function routeFor(
  agent: RoutedAgent,
  size: TaskSize,
  overrides: RouteOverrides | undefined,
  codex: readonly CodexModel[],
): ModelChoice {
  if (staleModel(agent, size, overrides, codex)) return defaultRoute(agent, size, codex)
  return overrides?.[agent]?.[size] ?? defaultRoute(agent, size, codex)
}

// Jamais appliquée en silence : l'interface la montre et laisse l'utilisateur l'accepter.
export function creditSuggestion(agent: RoutedAgent, size: TaskSize, credits: Credits): CreditSuggestion | null {
  const level = credits[agent] ?? 'ok'
  const other = routedAgents.find((candidate) => candidate !== agent)!
  if (level === 'out' && (credits[other] ?? 'ok') !== 'out')
    return { agent: other, size, reason: `${agentLabel[agent]} est à court de crédits, ${agentLabel[other]} est proposé` }
  const index = taskSizes.indexOf(size)
  if (level === 'low' && index > 0)
    return {
      agent,
      size: taskSizes[index - 1]!,
      reason: `Crédits de ${agentLabel[agent]} bas : un cran plus bas est proposé`,
    }
  return null
}

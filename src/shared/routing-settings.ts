import { z } from 'zod'
import { creditLevels, efforts, type ModelChoice } from './model-routing'
import { taskSizes } from './task-size'

// Le nom du modèle devient un argument du CLI : il ne peut jamais ressembler à une option.
export const modelName = z.string().regex(/^[A-Za-z0-9][\w.:-]{0,79}$/)
const choice = z.strictObject({ model: modelName.nullable(), effort: z.enum(efforts) })
const routePatch = z.union([
  choice,
  z.strictObject({ effort: choice.shape.effort, initialModel: choice.shape.model }),
  z.strictObject({ model: choice.shape.model, initialEffort: choice.shape.effort }),
])
export type RoutePatch = z.output<typeof routePatch>

const bySize = <T extends z.ZodType>(route: T) =>
  z.strictObject(Object.fromEntries(taskSizes.map((size) => [size, route.optional()])))
const perAgent = <T extends z.ZodType>(value: T) =>
  z.strictObject({ 'claude-code': value.optional(), codex: value.optional() })

// Réglages facultatifs : choix enregistrés par agent et taille, et crédits déclarés par agent.
const routingSchema = <T extends z.ZodType>(route: T) => z.strictObject({
  routes: perAgent(bySize(route)).default({}),
  credits: perAgent(z.enum(creditLevels)).default({}),
})
export const modelRoutingSchema = routingSchema(choice)
export const modelRoutingPatchSchema = routingSchema(routePatch)
export type ModelRoutingPatch = z.output<typeof modelRoutingPatchSchema>
export type ModelRouting = z.output<typeof modelRoutingSchema>
export const emptyModelRouting: ModelRouting = { routes: {}, credits: {} }

// Les valeurs initiales servent seulement à créer une entrée qui n'a encore jamais été mémorisée.
function mergeRoute(saved: ModelChoice | undefined, patch: RoutePatch): ModelChoice {
  if ('initialModel' in patch) return { model: saved ? saved.model : patch.initialModel, effort: patch.effort }
  if ('initialEffort' in patch) return { model: patch.model, effort: saved?.effort ?? patch.initialEffort }
  return patch
}

export function mergeModelRouting(saved: ModelRouting, patch: ModelRoutingPatch): ModelRouting {
  const routes = { ...saved.routes }
  for (const agent of Object.keys(patch.routes) as (keyof ModelRouting['routes'])[]) {
    const next = { ...saved.routes[agent] }
    for (const size of taskSizes) {
      const change = patch.routes[agent]?.[size]
      if (change) next[size] = mergeRoute(next[size], change)
    }
    routes[agent] = next
  }
  return { routes, credits: { ...saved.credits, ...patch.credits } }
}

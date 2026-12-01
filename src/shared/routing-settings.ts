import { z } from 'zod'
import { creditLevels, efforts } from './model-routing'
import { taskSizes } from './task-size'

// Le nom du modèle devient un argument du CLI : il ne peut jamais ressembler à une option.
export const modelName = z.string().regex(/^[A-Za-z0-9][\w.:-]{0,79}$/)
const choice = z.strictObject({ model: modelName.nullable(), effort: z.enum(efforts) })
const bySize = z.strictObject(Object.fromEntries(taskSizes.map((size) => [size, choice.optional()])))
const perAgent = <T extends z.ZodType>(value: T) =>
  z.strictObject({ 'claude-code': value.optional(), codex: value.optional() })

// Réglages facultatifs : choix enregistrés par agent et taille, et crédits déclarés par agent.
export const modelRoutingSchema = z.strictObject({
  routes: perAgent(bySize).default({}),
  credits: perAgent(z.enum(creditLevels)).default({}),
})
export type ModelRouting = z.output<typeof modelRoutingSchema>
export const emptyModelRouting: ModelRouting = { routes: {}, credits: {} }

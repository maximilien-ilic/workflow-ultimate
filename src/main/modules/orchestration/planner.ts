import { z } from 'zod'
import {
  MAX_PLANNED_TASKS, plannedTaskSchema, type IpcRequest, type PlannedTask,
} from '../../../shared/ipc'
import { readOnlyArgs, runReadOnlyAgent } from '../agents/read-only'

type PlanRequest = IpcRequest<'tasks:plan'>
type Choice = Pick<PlanRequest, 'model' | 'effort'> | undefined

const planSchema = z.array(plannedTaskSchema).min(1, 'aucune tâche').max(MAX_PLANNED_TASKS, `plus de ${MAX_PLANNED_TASKS} tâches`)

const plannerPrompt = (goal: string) =>
  `Découpe l'objectif ci-dessous en au plus ${MAX_PLANNED_TASKS} tâches indépendantes et réalisables.\n` +
  'Réponds uniquement par un tableau JSON, sans autre texte ni commentaire. ' +
  'Chaque élément a trois champs : "title" (court), "description" (le travail attendu) et "size" ' +
  '("small", "medium" ou "large"). Ne modifie aucun fichier.\n\n' +
  `Objectif :\n${goal}`

// Lecture seule : le planificateur propose, il ne touche pas au dépôt.
export function plannerArgs(agent: PlanRequest['agent'], goal: string, choice: Choice): string[] {
  return [...readOnlyArgs(agent, choice), '--', plannerPrompt(goal)]
}

const OPENERS: Record<string, string> = { '[': ']', '{': '}' }

// Indexer les fins en une passe permet de reprendre après une ouverture non fermée.
function balancedEnds(text: string): Int32Array {
  const ends = new Int32Array(text.length)
  const stack: number[] = []
  let inString = false
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index)
    if (inString) {
      if (char === '\\') index++
      else if (char === '"') inString = false
    } else if (char === '"' && stack.length > 0) inString = true
    else if (OPENERS[char]) stack.push(index)
    else if (char === ']' || char === '}') {
      const start = stack.pop()
      if (start !== undefined && OPENERS[text.charAt(start)] === char) ends[start] = index + 1
      else stack.length = 0
    }
  }
  return ends
}

// Les blocs équilibrés sont lus entiers, sans chercher de plan à l'intérieur d'une autre structure.
function* jsonBlocks(output: string): Generator<unknown> {
  const ends = balancedEnds(output)
  for (let start = 0; start < output.length; start++) {
    const end = ends[start]!
    if (!end) continue
    try {
      yield JSON.parse(output.slice(start, end))
    } catch { /* texte entre crochets, pas du JSON : on cherche le bloc suivant */ }
    start = end - 1
  }
}

// L'agent écrit « description » ; une tâche du tableau porte un « body ».
function toTasks(value: unknown): unknown {
  const list = Array.isArray(value) ? value : (value as { tasks?: unknown } | null)?.tasks
  if (!Array.isArray(list)) return list
  return list.map((item: unknown) => {
    if (typeof item !== 'object' || item === null) return item
    const { description, ...rest } = item as Record<string, unknown>
    return { ...rest, body: rest['body'] ?? description }
  })
}

// Le premier bloc JSON qui respecte le schéma gagne ; sinon on rend l'erreur du premier bloc JSON trouvé.
export function parsePlan(output: string): PlannedTask[] {
  let firstError: z.ZodError | undefined
  for (const block of jsonBlocks(output)) {
    const parsed = planSchema.safeParse(toTasks(block))
    if (parsed.success) return parsed.data
    firstError ??= parsed.error
  }
  if (firstError) throw new Error(`Plan invalide : ${z.prettifyError(firstError)}`)
  throw new Error('Plan invalide : aucune liste JSON valide dans la réponse de l’agent.')
}

export async function planTasks(
  { agent, goal, model, effort }: Pick<PlanRequest, 'agent' | 'goal' | 'model' | 'effort'>,
  cwd: string,
  bins: Record<PlanRequest['agent'], string>,
  run = runReadOnlyAgent,
): Promise<PlannedTask[]> {
  return parsePlan(await run(agent, bins[agent], plannerArgs(agent, goal, { model, effort }), cwd))
}

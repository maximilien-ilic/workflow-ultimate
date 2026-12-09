import { z } from 'zod'
import {
  MAX_PLANNED_TASKS, plannedTaskSchema, type IpcRequest, type PlannedTask,
} from '../../../shared/ipc'
import { readOnlyArgs, runReadOnlyAgent, stdinPromptArgs } from '../agents/read-only'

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
export function plannerArgs(agent: PlanRequest['agent'], choice: Choice): string[] {
  return [...readOnlyArgs(agent, choice), ...stdinPromptArgs(agent)]
}

type Frame = {
  start: number
  close: ']' | '}'
  next: 'first' | 'key' | 'colon' | 'value' | 'separator'
}

// Une chaîne peut s'arrêter sans guillemet à la fin de la ligne. JSON.parse valide
// ensuite sa fermeture et ses échappements, sans rescanner la ligne pour chaque guillemet.
const scalarToken = /"(?:[^"\\\r\n]|\\[^\r\n])*"?|true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y

function readScalar(text: string, start: number): { end: number; valid: boolean } {
  scalarToken.lastIndex = start
  const token = scalarToken.exec(text)?.[0]
  if (!token) return { end: start + 1, valid: false }
  const end = scalarToken.lastIndex
  if (token[0] !== '"') return { end, valid: true }
  try {
    JSON.parse(token)
    return { end, valid: true }
  } catch {
    return { end, valid: false }
  }
}

// Indexe seulement les conteneurs JSON valides. Une erreur de syntaxe écarte les
// conteneurs encore ouverts, sans effacer ceux déjà lus ni relire leur contenu.
function jsonBlockEnds(text: string): Int32Array {
  const ends = new Int32Array(text.length)
  const stack: Frame[] = []
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index)
    if (' \t\r\n'.includes(char)) continue
    const frame = stack.at(-1)
    if (frame) {
      if (char === frame.close && (frame.next === 'first' || frame.next === 'separator')) {
        ends[frame.start] = index + 1
        stack.pop()
        continue
      }
      if (frame.next === 'first') frame.next = frame.close === ']' ? 'value' : 'key'
      if (frame.next === 'separator' && char === ',') {
        frame.next = frame.close === ']' ? 'value' : 'key'
        continue
      }
      if (frame.next === 'colon' && char === ':') {
        frame.next = 'value'
        continue
      }
      if (frame.next === 'value' && (char === '[' || char === '{')) {
        frame.next = 'separator'
      } else if (frame.next === 'value' || (frame.next === 'key' && char === '"')) {
        const { end, valid } = readScalar(text, index)
        index = end - 1
        if (valid) frame.next = frame.next === 'key' ? 'colon' : 'separator'
        else stack.length = 0
        continue
      } else {
        stack.length = 0
      }
    }
    if (char === '[' || char === '{')
      stack.push({ start: index, close: char === '[' ? ']' : '}', next: 'first' })
  }
  return ends
}

// Les blocs JSON sont lus entiers, sans chercher de plan à l'intérieur d'une autre structure.
export function* jsonBlocks(output: string): Generator<unknown> {
  const ends = jsonBlockEnds(output)
  for (let start = 0; start < output.length; start++) {
    const end = ends[start]!
    if (!end) continue
    yield JSON.parse(output.slice(start, end))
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
  return parsePlan(await run(agent, bins[agent], plannerArgs(agent, { model, effort }), cwd, plannerPrompt(goal)))
}

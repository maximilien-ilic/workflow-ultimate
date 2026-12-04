import { execFile } from 'node:child_process'
import { z } from 'zod'
import {
  MAX_PLANNED_TASKS, plannedTaskSchema, type IpcRequest, type PlannedTask,
} from '../../../shared/ipc'
import { agentEnv } from '../agents/agent-env'

type PlanRequest = IpcRequest<'tasks:plan'>
type Choice = Pick<PlanRequest, 'model' | 'effort'> | undefined
type Run = (bin: string, args: string[], cwd: string, env: Record<string, string>) => Promise<string>

export const PLANNER_TIMEOUT_MS = 5 * 60_000
const PLANNER_MAX_OUTPUT_BYTES = 1_000_000
const planSchema = z.array(plannedTaskSchema).min(1, 'aucune tâche').max(MAX_PLANNED_TASKS, `plus de ${MAX_PLANNED_TASKS} tâches`)

const plannerPrompt = (goal: string) =>
  `Découpe l'objectif ci-dessous en au plus ${MAX_PLANNED_TASKS} tâches indépendantes et réalisables.\n` +
  'Réponds uniquement par un tableau JSON, sans autre texte ni commentaire. ' +
  'Chaque élément a trois champs : "title" (court), "description" (le travail attendu) et "size" ' +
  '("small", "medium" ou "large"). Ne modifie aucun fichier.\n\n' +
  `Objectif :\n${goal}`

// Lecture seule : le planificateur propose, il ne touche pas au dépôt.
export function plannerArgs(agent: PlanRequest['agent'], goal: string, choice: Choice): string[] {
  const prompt = plannerPrompt(goal)
  if (agent === 'claude-code')
    return [
      '--print', '--permission-mode', 'plan',
      ...(choice?.model ? ['--model', choice.model] : []),
      ...(choice?.effort ? ['--effort', choice.effort] : []),
      '--', prompt,
    ]
  return [
    'exec', '--sandbox', 'read-only',
    ...(choice?.model ? ['-m', choice.model] : []),
    ...(choice?.effort ? ['-c', `model_reasoning_effort=${JSON.stringify(choice.effort)}`] : []),
    '--', prompt,
  ]
}

// L'agent peut entourer son JSON de texte ou d'un bloc de code : on prend du premier crochet ou accolade au dernier.
function extractJson(output: string): unknown {
  const start = output.search(/[[{]/)
  const end = Math.max(output.lastIndexOf(']'), output.lastIndexOf('}'))
  if (start === -1 || end < start) throw new Error('Plan invalide : aucune liste JSON dans la réponse de l’agent.')
  try {
    return JSON.parse(output.slice(start, end + 1))
  } catch {
    throw new Error('Plan invalide : la réponse de l’agent n’est pas du JSON valide.')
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

export function parsePlan(output: string): PlannedTask[] {
  const parsed = planSchema.safeParse(toTasks(extractJson(output)))
  if (!parsed.success) throw new Error(`Plan invalide : ${z.prettifyError(parsed.error)}`)
  return parsed.data
}

export const runAgent: Run = (bin, args, cwd, env) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      bin, args, { cwd, env, timeout: PLANNER_TIMEOUT_MS, maxBuffer: PLANNER_MAX_OUTPUT_BYTES },
      (error, stdout) => (error ? reject(new Error(`L’agent planificateur a échoué : ${error.message}`)) : resolve(stdout)),
    )
    child.stdin?.end()
  })

export async function planTasks(
  { agent, goal, model, effort }: Pick<PlanRequest, 'agent' | 'goal' | 'model' | 'effort'>,
  cwd: string,
  bins: Record<PlanRequest['agent'], string>,
  run: Run = runAgent,
): Promise<PlannedTask[]> {
  return parsePlan(await run(bins[agent], plannerArgs(agent, goal, { model, effort }), cwd, agentEnv(agent)))
}

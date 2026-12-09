import type { DatabaseSync } from 'node:sqlite'
import { recipeSteps, type IpcRequest, type RecipeRun, type RecipeStep } from '../../../shared/ipc'

export type RecipeState = RecipeRun & { projectId: string; worktreePath: string | null }
export type StepOutcome =
  | { kind: 'done'; detail?: string; patch?: Partial<Pick<RecipeState, 'branch' | 'worktreePath' | 'prUrl'>> }
  | { kind: 'waiting'; detail?: string }
  // `rewind` : l'étape à reprendre si celle-ci ne peut plus avoir lieu (le worktree a disparu).
  | { kind: 'failed'; detail: string; rewind?: RecipeStep }
// `context` : ce dont l'étape a besoin pour agir (la fenêtre qui a lancé la recette).
export type StepRunner<Context> = (run: RecipeState, signal: AbortSignal, context: Context) => Promise<StepOutcome>

const columns = `id, project_id AS projectId, task_id AS taskId, agent, step, status, detail, branch,
  worktree_path AS worktreePath, pr_url AS prUrl`
const RESTART_DETAIL = 'Interrompue par le redémarrage de l’appli : reprenez-la quand vous voulez.'
const STOPPED_DETAIL = 'Arrêtée par vous : reprenez-la quand vous voulez.'

export function createRecipes<Context>(
  db: DatabaseSync,
  runners: Record<RecipeStep, StepRunner<Context>>,
  notify: () => void,
  onStop: (run: RecipeState) => void = () => {},
) {
  const running = new Map<number, { abort: AbortController; settled: Promise<void> }>()
  const contexts = new Map<number, Context>()
  let closed = false
  const get = (id: number) => db.prepare(`SELECT ${columns} FROM recipe_runs WHERE id = ?`).get(id) as RecipeState | undefined
  const require = (id: number) => get(id) ?? (() => { throw new Error('Recette inconnue.') })()

  function save(id: number, fields: Record<string, string | null>): void {
    const names = Object.keys(fields)
    db.prepare(`UPDATE recipe_runs SET ${names.map((name) => `${name} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...Object.values(fields), Date.now(), id)
    notify()
  }

  function finishStep(run: RecipeState, outcome: Extract<StepOutcome, { kind: 'done' }>): void {
    const next = recipeSteps[recipeSteps.indexOf(run.step) + 1]
    const { branch = run.branch, worktreePath = run.worktreePath, prUrl = run.prUrl } = outcome.patch ?? {}
    save(run.id, {
      step: next ?? run.step,
      status: next ? 'running' : 'done',
      detail: outcome.detail ?? '',
      branch, worktree_path: worktreePath, pr_url: prUrl,
    })
  }

  async function runStep(run: RecipeState, signal: AbortSignal): Promise<StepOutcome> {
    try {
      return await runners[run.step](run, signal, contexts.get(run.id) as Context)
    } catch (error) {
      return { kind: 'failed', detail: (error as Error).message }
    }
  }

  async function advance(id: number, abort: AbortController): Promise<void> {
    for (;;) {
      const run = get(id)
      if (!run || run.status !== 'running' || abort.signal.aborted) return
      const outcome = await runStep(run, abort.signal)
      // L'arrêt a pu arriver pendant l'étape : son résultat n'est alors plus appliqué.
      if (abort.signal.aborted || get(id)?.status !== 'running') return
      // Le sondage ne réécrit pas un état d'attente inchangé : le renderer n'est pas prévenu pour rien.
      if (outcome.kind === 'waiting') return (outcome.detail ?? '') === run.detail ? undefined : save(id, { detail: outcome.detail ?? '' })
      if (outcome.kind === 'failed') return save(id, { status: 'failed', detail: outcome.detail, step: outcome.rewind ?? run.step })
      finishStep(run, outcome)
    }
  }

  // `after` : l'étape précédente, arrêtée mais pas encore terminée, doit finir avant que la suivante parte.
  function launch(id: number, after: Promise<void> = Promise.resolve()): void {
    if (closed) return
    const abort = new AbortController()
    const settled = after.then(() => advance(id, abort)).finally(() => {
      if (running.get(id)?.abort === abort) running.delete(id)
    })
    running.set(id, { abort, settled })
  }

  function start({ projectId, taskId, agent }: IpcRequest<'recipes:start'>, context: Context): number {
    if (!db.prepare('SELECT 1 FROM tasks WHERE id = ? AND project_id = ?').get(taskId, projectId))
      throw new Error(`Tâche inconnue (${taskId}).`)
    if (db.prepare("SELECT 1 FROM recipe_runs WHERE task_id = ? AND status != 'done'").get(taskId))
      throw new Error('Une recette est déjà en cours ou à reprendre pour cette tâche.')
    const { lastInsertRowid } = db.prepare(`
      INSERT INTO recipe_runs (project_id, task_id, agent, step, status, updated_at)
      VALUES (?, ?, ?, ?, 'running', ?)
    `).run(projectId, taskId, agent, recipeSteps[0], Date.now())
    const id = Number(lastInsertRowid)
    contexts.set(id, context)
    notify()
    launch(id)
    return id
  }

  function stop(id: number): void {
    const run = require(id)
    running.get(id)?.abort.abort()
    if (run.status === 'running') onStop(run)
    db.prepare("UPDATE recipe_runs SET status = 'stopped', detail = ?, updated_at = ? WHERE id = ? AND status = 'running'")
      .run(STOPPED_DETAIL, Date.now(), id)
    notify()
  }

  function resume(id: number, context: Context): void {
    const run = require(id)
    if (run.status !== 'stopped' && run.status !== 'failed') throw new Error('Seule une recette arrêtée ou en échec peut reprendre.')
    const previous = running.get(id)?.settled
    contexts.set(id, context)
    // Le détail de l’échec indique à l’étape agent ce que l’utilisateur a choisi de reprendre.
    save(id, { status: 'running' })
    launch(id, previous)
  }

  return {
    start,
    stop,
    resume,
    list: (projectId: string) =>
      db.prepare(`SELECT ${columns} FROM recipe_runs WHERE project_id = ? ORDER BY id`).all(projectId) as RecipeState[],
    // Les étapes qui attendent (la fin d'un agent) sont réinterrogées ; celles qui tournent déjà sont laissées.
    tick(): void {
      const ids = db.prepare("SELECT id FROM recipe_runs WHERE status = 'running'").all() as { id: number }[]
      for (const { id } of ids) if (!running.has(id)) launch(id)
    },
    recoverInterrupted(): void {
      db.prepare("UPDATE recipe_runs SET status = 'stopped', detail = ? WHERE status = 'running'").run(RESTART_DETAIL)
      notify()
    },
    // Fermeture de l'appli : les étapes en cours s'arrêtent, rien ne repart. La base les garde « en cours »,
    // et le prochain démarrage les marque interrompues (recoverInterrupted).
    close(): void {
      closed = true
      for (const { abort } of running.values()) abort.abort()
    },
    idle: async () => { while (running.size) await Promise.all([...running.values()].map(({ settled }) => settled)) },
  }
}

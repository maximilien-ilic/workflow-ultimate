import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { WebContents } from 'electron'
import type {
  AgentSession, AgentState, IpcRequest, TaskAgentStarted, Worker, WorkerAttempt, WorkerStatus,
} from '../../../shared/ipc'
import type { AgentSessions } from '../agents/sessions'
import { withoutControl } from '../terminals/paste'
import type { DispatchRequest } from './task-dispatch'

export type WorkerDeps = {
  // Lance l'agent de la tâche (worktree, dossier de tâche, prompt) ou échoue sans rien lier.
  dispatch(request: DispatchRequest, owner: WebContents): Promise<void>
  start: AgentSessions['start']
  resume: AgentSessions['resume']
  isOpen: AgentSessions['isOpen']
  kill(terminalId: string): void
  // SIGKILL au groupe de processus du terminal (l'agent et ses sous-processus).
  forceKill(terminalId: string): void
  // Ouvre le terminal de l'agent dans la fenêtre, comme un envoi de tâche.
  announce(owner: WebContents, event: TaskAgentStarted): void
}

type WorkerRow = Omit<Worker, 'status' | 'attempts'> & { projectId: string; title: string }
type Capture = { attemptId?: number; text: string }

// Fin de sortie gardée par essai : assez pour lire le dernier tour sans charger tout l'historique du terminal.
export const MAX_WORKER_OUTPUT_CHARS = 50_000
const TERMINAL_SIZE = { cols: 120, rows: 30 }
// Délais avant et après l'arrêt forcé du groupe de processus du terminal.
export const WORKER_CLOSE_TIMEOUT_MS = 10_000
export const WORKER_FORCE_KILL_TIMEOUT_MS = 3_000
const STATUS_OF_STATE: Record<AgentState, WorkerStatus> = {
  starting: 'running', working: 'running', waiting: 'running', done: 'done', error: 'failed',
}
// CSI, OSC, désignation de jeu de caractères et autres échappements à deux caractères.
// eslint-disable-next-line no-control-regex -- séquences d'échappement du terminal
const TERMINAL_SEQUENCES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[()][0-9A-Za-z]|[@-Z\\-_])/g
const workerColumns = `workers.id, workers.project_id AS projectId, task_id AS taskId, workers.agent, branch,
  worktree_path AS worktreePath, tasks.title AS title`

const LINKED_ELSEWHERE = 'La tâche est liée à une autre session : relance refusée.'
const readable = (raw: string) => withoutControl(raw.replace(TERMINAL_SEQUENCES, ''))
const retryPrompt = (title: string) =>
  `Reprends la tâche « ${title} » là où l’essai précédent s’est arrêté. Relis AGENTS.md et le dossier de la tâche sous specs/ (spec.md, plan.md, progress.md), puis continue.`

export function createWorkers(db: DatabaseSync, deps: WorkerDeps) {
  const captures = new Map<string, Capture>() // terminal → sortie de l'essai
  const changing = new Set<number>() // workers en cours d'arrêt ou de relance
  const exits = new Map<string, () => void>() // terminal en cours de fermeture → attente de sa sortie
  const closing = new Set<number>() // essais fermés pour une relance : leur état final ne change plus
  // Aucun agent ne survit à l'appli : un essai encore « en cours » a été interrompu.
  db.prepare("UPDATE worker_attempts SET status = 'failed', updated_at = ? WHERE status = 'running'").run(Date.now())

  const workerRow = (id: number) => {
    const row = db.prepare(`SELECT ${workerColumns} FROM workers JOIN tasks ON tasks.id = task_id WHERE workers.id = ?`)
      .get(id) as WorkerRow | undefined
    if (!row) throw new Error('Worker inconnu.')
    return row
  }
  const attempts = (workerId: number) => db.prepare(`
    SELECT id, session_id AS sessionId, status, started_at AS startedAt FROM worker_attempts WHERE worker_id = ? ORDER BY id
  `).all(workerId) as WorkerAttempt[]
  const lastAttempt = (workerId: number) => attempts(workerId).at(-1)!
  const captureOf = (attemptId: number) => [...captures].find(([, capture]) => capture.attemptId === attemptId)

  function list(projectId: string): Worker[] {
    const rows = db.prepare(`SELECT ${workerColumns} FROM workers JOIN tasks ON tasks.id = task_id
      WHERE workers.project_id = ? ORDER BY workers.id`).all(projectId) as WorkerRow[]
    return rows.map(({ id, taskId, agent, branch, worktreePath }) => {
      const tries = attempts(id)
      return { id, taskId, agent, branch, worktreePath, status: tries.at(-1)!.status, attempts: tries }
    })
  }

  function addAttempt(workerId: number, sessionId: string, terminalId: string): void {
    const now = Date.now()
    const { lastInsertRowid } = db.prepare(`INSERT INTO worker_attempts (worker_id, session_id, status, started_at, updated_at)
      VALUES (?, ?, 'running', ?, ?)`).run(workerId, sessionId, now, now)
    captures.get(terminalId)!.attemptId = Number(lastInsertRowid)
  }

  // La sortie arrive dès le lancement du PTY, avant que l'essai existe en base.
  async function capturing<T>(launch: (terminalId: string) => Promise<T>): Promise<{ terminalId: string; result: T }> {
    const terminalId = randomUUID()
    captures.set(terminalId, { text: '' })
    try {
      return { terminalId, result: await launch(terminalId) }
    } catch (error) {
      captures.delete(terminalId)
      throw error
    }
  }

  async function start({ projectId, taskId, agent }: IpcRequest<'workers:start'>, owner: WebContents): Promise<Worker[]> {
    const { terminalId } = await capturing((id) => deps.dispatch({ projectId, id: taskId, agent, terminalId: id }, owner))
    const launched = db.prepare(`SELECT agent_session_id AS sessionId, agent_branch AS branch,
      (SELECT cwd FROM agent_sessions WHERE id = tasks.agent_session_id) AS cwd FROM tasks WHERE id = ?`)
      .get(taskId) as { sessionId: string; branch: string; cwd: string }
    const { lastInsertRowid } = db.prepare(`INSERT INTO workers (project_id, task_id, agent, branch, worktree_path, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(projectId, taskId, agent, launched.branch, launched.cwd, Date.now())
    addAttempt(Number(lastInsertRowid), launched.sessionId, terminalId)
    return list(projectId)
  }

  function saveAttempt(attemptId: number, fields: { status?: WorkerStatus; output?: string }): void {
    const names = Object.keys(fields)
    db.prepare(`UPDATE worker_attempts SET ${names.map((name) => `${name} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...Object.values(fields), Date.now(), attemptId)
  }

  function stop(id: number): Promise<Worker[]> {
    const worker = workerRow(id)
    const attempt = lastAttempt(id)
    if (changing.has(id)) throw new Error('Un arrêt ou une relance est déjà en cours pour ce worker.')
    const open = deps.isOpen(attempt.sessionId)
    // Un agent qui a fini son tour reste ouvert : l'arrêter permet de le relancer.
    if (attempt.status !== 'running' && !open) throw new Error('Ce worker ne tourne pas.')
    const terminalId = open ? terminalOf(attempt.id) : null
    changing.add(id)
    const closed = terminalId ? closeTerminal(terminalId) : Promise.resolve()
    return closed.then(() => {
      saveAttempt(attempt.id, { status: 'stopped' })
      return list(worker.projectId)
    }).finally(() => { changing.delete(id) })
  }

  // Claude Code reprend toujours sa conversation ; Codex seulement s'il a déjà donné son identifiant de thread.
  function resumable(sessionId: string): boolean {
    return Boolean(db.prepare("SELECT 1 FROM agent_sessions WHERE id = ? AND (agent = 'claude-code' OR external_id IS NOT NULL)")
      .get(sessionId))
  }

  async function relaunch(worker: WorkerRow, sessionId: string, owner: WebContents) {
    const prompt = retryPrompt(worker.title)
    return capturing((terminalId) => resumable(sessionId)
      ? deps.resume(sessionId, { terminalId, prompt, ...TERMINAL_SIZE }, owner)
      : deps.start({ cwd: worker.worktreePath, agent: worker.agent, terminalId, prompt, ...TERMINAL_SIZE }, owner))
  }

  // Vrai si le terminal sort avant le délai ; l'attente reste enregistrée pour le délai suivant.
  function exitsWithin(exited: Promise<void>, ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), ms)
      void exited.then(() => {
        clearTimeout(timer)
        resolve(true)
      })
    })
  }

  function terminalOf(attemptId: number): string {
    const capture = captureOf(attemptId)
    if (!capture) throw new Error('Terminal de l’essai introuvable : arrêtez-le à la main.')
    return capture[0]
  }

  async function closeTerminal(terminalId: string): Promise<void> {
    const exited = new Promise<void>((resolve) => exits.set(terminalId, resolve))
    try {
      deps.kill(terminalId)
      if (await exitsWithin(exited, WORKER_CLOSE_TIMEOUT_MS)) return
      deps.forceKill(terminalId)
      if (await exitsWithin(exited, WORKER_FORCE_KILL_TIMEOUT_MS)) return
      throw new Error('Le terminal de l’essai tourne encore malgré l’arrêt forcé.')
    } finally {
      exits.delete(terminalId)
    }
  }

  const linkedSession = (taskId: number) =>
    (db.prepare('SELECT agent_session_id AS id FROM tasks WHERE id = ?').get(taskId) as { id: string | null }).id

  async function retry(id: number, owner: WebContents): Promise<Worker[]> {
    const worker = workerRow(id)
    const previous = lastAttempt(id)
    if (changing.has(id) || previous.status === 'running') throw new Error('Arrêtez le worker avant de le relancer.')
    if (linkedSession(worker.taskId) !== previous.sessionId) throw new Error(LINKED_ELSEWHERE)
    changing.add(id)
    try {
      if (deps.isOpen(previous.sessionId)) {
        closing.add(previous.id)
        await closeTerminal(terminalOf(previous.id))
      }
      const { terminalId, result: session } = await relaunch(worker, previous.sessionId, owner)
      const linked = db.prepare('UPDATE tasks SET agent_session_id = ? WHERE id = ? AND agent_session_id = ?')
        .run(session.id, worker.taskId, previous.sessionId)
      if (!linked.changes) {
        await closeTerminal(terminalId)
        throw new Error(LINKED_ELSEWHERE)
      }
      addAttempt(id, session.id, terminalId)
      deps.announce(owner, { session, terminalId, branch: worker.branch })
    } finally {
      closing.delete(previous.id)
      changing.delete(id)
    }
    return list(worker.projectId)
  }

  return {
    list,
    start,
    stop,
    retry,
    output(attemptId: number): string {
      const capture = captureOf(attemptId)
      if (capture) return readable(capture[1].text)
      const row = db.prepare('SELECT output FROM worker_attempts WHERE id = ?').get(attemptId) as { output: string } | undefined
      if (!row) throw new Error('Essai inconnu.')
      return row.output
    },
    onOutput(terminalId: string, data: string): void {
      const capture = captures.get(terminalId)
      if (capture) capture.text = (capture.text + data).slice(-MAX_WORKER_OUTPUT_CHARS)
    },
    onExit(terminalId: string): void {
      const capture = captures.get(terminalId)
      captures.delete(terminalId)
      if (capture?.attemptId) saveAttempt(capture.attemptId, { output: readable(capture.text) })
      exits.get(terminalId)?.()
    },
    // L'état de la session fait celui de son dernier essai, sauf après un arrêt ou une fermeture pour relance.
    onSessionState(session: AgentSession): void {
      const attempt = db.prepare(`SELECT id, status FROM worker_attempts WHERE session_id = ? ORDER BY id DESC LIMIT 1`)
        .get(session.id) as { id: number; status: WorkerStatus } | undefined
      if (!attempt || attempt.status === 'stopped' || closing.has(attempt.id)) return
      const capture = captureOf(attempt.id)
      saveAttempt(attempt.id, { status: STATUS_OF_STATE[session.state], ...(capture && { output: readable(capture[1].text) }) })
    },
  }
}

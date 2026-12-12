import type { DatabaseSync } from 'node:sqlite'
import type { IpcRequest, Run, RunMessage } from '../../../shared/ipc'
import { CliInvalidRequestError } from '../shell/cli-errors'
import type { createAgentQueue } from './agent-queue'

export type RunDeps = {
  // File de prompts : tout de suite si l'agent a fini son tour, sinon à la fin ; elle nettoie et encadre le collage.
  queue: Pick<ReturnType<typeof createAgentQueue>, 'sendMany' | 'list' | 'remove'>
  changed(projectId: string): void
  // Une question attend l'humain : elle lui est posée, ou elle est escaladée.
  humanNeeded(runTitle: string, text: string): void
}
export type AskRequest = { to: number | 'human'; question: string; timeoutSeconds: number }
export type AskResult =
  | { id: number; status: 'answered'; answer: string }
  | { id: number; status: 'escalated'; reason: 'timeout' | 'unreachable' }
type MessageRow = RunMessage & { runId: number }
type RunRow = { id: number; title: string; projectId: string }

const messageFields = `id, from_worker_id AS fromWorkerId, to_worker_id AS toWorkerId, question, status, answer,
  answered_by AS answeredBy, created_at AS createdAt`
const REPLY_HINT = 'Réponds avec : workflow-ultimate runs reply'
const REMOVED_ERROR = 'Question abandonnée : le projet de ce run a été retiré.'
const questionPrompt = (id: number, asker: string, title: string, question: string) =>
  `Question n°${id} de ${asker} (run « ${title} ») :\n${question}\n${REPLY_HINT} ${id} "<réponse>"`
type Waiter = { resolve(result: AskResult): void; reject(error: Error): void }

export function createRuns(db: DatabaseSync, deps: RunDeps) {
  const waiters = new Map<number, Waiter>() // question → agent qui attend sa réponse
  const timers = new Map<number, NodeJS.Timeout>()
  // shortcut: en mémoire seulement (pas de colonne SQLite), le signal disparaît au redémarrage ; à persister si besoin.
  const undelivered = new Set<number>()
  const send = async (sessionId: string, text: string) => (await deps.queue.sendMany([sessionId], text))[0]!.status
  // Les délais ne survivent pas à l'appli : une question encore en attente passe à l'humain.
  db.prepare("UPDATE run_messages SET status = 'escalated' WHERE status = 'pending'").run()

  const runRow = (id: number) =>
    db.prepare('SELECT id, title, project_id AS projectId FROM runs WHERE id = ?').get(id) as RunRow
  const workerIds = (runId: number) =>
    (db.prepare('SELECT worker_id AS id FROM run_workers WHERE run_id = ? ORDER BY worker_id').all(runId) as { id: number }[])
      .map(({ id }) => id)
  const messages = (runId: number) =>
    (db.prepare(`SELECT ${messageFields} FROM run_messages WHERE run_id = ? ORDER BY id`).all(runId) as unknown as RunMessage[])
      .map((message) => (undelivered.has(message.id) ? { ...message, undelivered: true as const } : message))
  const messageRow = (id: number) =>
    db.prepare(`SELECT run_id AS runId, ${messageFields} FROM run_messages WHERE id = ?`).get(id) as MessageRow | undefined
  const latestSession = (workerId: number) =>
    (db.prepare('SELECT session_id AS id FROM worker_attempts WHERE worker_id = ? ORDER BY id DESC LIMIT 1')
      .get(workerId) as { id: string }).id
  const workerLabel = (workerId: number) => {
    const { title } = db.prepare('SELECT title FROM workers JOIN tasks ON tasks.id = task_id WHERE workers.id = ?')
      .get(workerId) as { title: string }
    return `worker ${workerId} (« ${title} »)`
  }

  // Le worker de la session (son dernier essai) et son run.
  function member(sessionId: string): { workerId: number; run: RunRow } {
    const row = db.prepare(`SELECT worker_attempts.worker_id AS workerId, run_id AS runId FROM worker_attempts
      JOIN run_workers ON run_workers.worker_id = worker_attempts.worker_id
      WHERE session_id = ? ORDER BY worker_attempts.id DESC LIMIT 1`).get(sessionId) as { workerId: number; runId: number } | undefined
    if (!row) throw new CliInvalidRequestError('Cette session n’appartient à aucun run.')
    return { workerId: row.workerId, run: runRow(row.runId) }
  }

  function list(projectId: string): Run[] {
    const rows = db.prepare('SELECT id, title FROM runs WHERE project_id = ? ORDER BY id').all(projectId) as RunRow[]
    return rows.map(({ id, title }) => ({ id, title, workerIds: workerIds(id), messages: messages(id) }))
  }

  function create({ projectId, title, workerIds: ids }: IpcRequest<'runs:create'>): Run[] {
    const unique = [...new Set(ids)]
    for (const id of unique) {
      if (!db.prepare('SELECT 1 FROM workers WHERE id = ? AND project_id = ?').get(id, projectId)) throw new Error('Worker inconnu.')
      if (db.prepare('SELECT 1 FROM run_workers WHERE worker_id = ?').get(id)) throw new Error(`Le worker ${id} est déjà dans un run.`)
    }
    db.exec('BEGIN')
    try {
      const { lastInsertRowid } = db.prepare('INSERT INTO runs (project_id, title, created_at) VALUES (?, ?, ?)')
        .run(projectId, title.trim(), Date.now())
      for (const id of unique) db.prepare('INSERT INTO run_workers (worker_id, run_id) VALUES (?, ?)').run(id, lastInsertRowid)
      db.exec('COMMIT')
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
    return list(projectId)
  }

  // Libère le minuteur de la question et rend son attente, s'il y en a une.
  function release(id: number): Waiter | undefined {
    const waiter = waiters.get(id)
    clearTimeout(timers.get(id))
    timers.delete(id)
    waiters.delete(id)
    return waiter
  }

  // Un projet retiré emporte ses questions en cascade : leur attente se termine ici. Trigger TEMP, hors du schéma.
  db.function('run_message_removed', (id) => {
    release(Number(id))?.reject(new CliInvalidRequestError(REMOVED_ERROR))
    return null
  })
  db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS run_message_removed AFTER DELETE ON run_messages
    BEGIN SELECT run_message_removed(OLD.id); END`)

  function escalate(id: number, reason: 'timeout' | 'unreachable'): void {
    if (!db.prepare("UPDATE run_messages SET status = 'escalated' WHERE id = ? AND status = 'pending'").run(id).changes) return
    const message = messageRow(id)!
    const run = runRow(message.runId)
    const target = message.toWorkerId === null ? 'vous' : workerLabel(message.toWorkerId)
    deps.humanNeeded(run.title, `Sans réponse de ${target} : ${message.question}`)
    release(id)?.resolve({ id, status: 'escalated', reason })
    deps.changed(run.projectId)
  }

  // Une question répondue ne doit plus être collée chez un destinataire encore occupé : on la retire de sa file.
  function dropQueuedQuestion(message: MessageRow): void {
    const prompt = questionPrompt(message.id, workerLabel(message.fromWorkerId), runRow(message.runId).title, message.question)
    const queued = deps.queue.list().find((item) => item.body === prompt)
    if (queued) deps.queue.remove(queued.id)
  }

  // La réponse va à l'agent qui attend encore, sinon à la session courante de son worker, par sa file de prompts.
  function settle(message: MessageRow, answer: string, by: 'agent' | 'human'): void {
    const done = db.prepare(`UPDATE run_messages SET status = 'answered', answer = ?, answered_by = ?, answered_at = ?
      WHERE id = ? AND status != 'answered'`).run(answer, by, Date.now(), message.id)
    if (!done.changes) throw new CliInvalidRequestError('Question déjà répondue.')
    dropQueuedQuestion(message)
    const waiter = release(message.id)
    waiter?.resolve({ id: message.id, status: 'answered', answer })
    const author = by === 'human' ? 'l’humain' : workerLabel(message.toWorkerId!)
    // La réponse reste dans l'historique (runs show) si la livraison échoue.
    if (!waiter) void send(latestSession(message.fromWorkerId), `Réponse de ${author} à ta question n°${message.id} : ${answer}`)
      .then((status) => {
        if (status !== 'refused') return
        undelivered.add(message.id)
        deps.changed(runRow(message.runId).projectId)
      })
      .catch((error: unknown) => console.warn(`Réponse de run non livrée : ${String(error)}`))
    deps.changed(runRow(message.runId).projectId)
  }

  async function ask(sessionId: string, { to, question, timeoutSeconds }: AskRequest, signal?: AbortSignal): Promise<AskResult> {
    const { workerId, run } = member(sessionId)
    const toWorkerId = to === 'human' ? null : to
    if (toWorkerId === workerId) throw new CliInvalidRequestError('Un worker ne peut pas se poser une question à lui-même.')
    if (toWorkerId !== null && !workerIds(run.id).includes(toWorkerId))
      throw new CliInvalidRequestError(`Le worker ${toWorkerId} n’est pas dans ce run.`)
    const now = Date.now()
    const id = Number(db.prepare(`INSERT INTO run_messages (run_id, from_worker_id, to_worker_id, question, status, deadline_at, created_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)`).run(run.id, workerId, toWorkerId, question, now + timeoutSeconds * 1000, now).lastInsertRowid)
    const answered = new Promise<AskResult>((resolve, reject) => {
      waiters.set(id, { resolve, reject })
      signal?.addEventListener('abort', () => {
        waiters.delete(id)
        reject(new Error('Client déconnecté.'))
      })
    })
    timers.set(id, setTimeout(() => escalate(id, 'timeout'), timeoutSeconds * 1000))
    deps.changed(run.projectId)
    const asker = workerLabel(workerId)
    if (toWorkerId === null) deps.humanNeeded(run.title, `${asker} : ${question}`)
    else {
      const prompt = questionPrompt(id, asker, run.title, question)
      // Sans attendre l'envoi : le délai et la déconnexion, déjà armés, terminent l'attente même si l'envoi bloque.
      void send(latestSession(toWorkerId), prompt).then(
        (status) => { if (status === 'refused') escalate(id, 'unreachable') },
        (error: unknown) => console.warn(`Question de run non livrée : ${String(error)}`),
      )
    }
    return answered
  }

  return {
    list,
    create,
    ask,
    // Run de l'agent courant, pour la CLI : ses workers et l'historique de ses questions.
    show(sessionId: string) {
      const { workerId, run } = member(sessionId)
      const workers = db.prepare(`SELECT workers.id, task_id AS taskId, tasks.title, workers.agent, branch
        FROM run_workers JOIN workers ON workers.id = worker_id JOIN tasks ON tasks.id = task_id
        WHERE run_id = ? ORDER BY workers.id`).all(run.id)
      return { id: run.id, title: run.title, workerId, workers, messages: messages(run.id) }
    },
    reply(sessionId: string, { messageId, answer }: { messageId: number; answer: string }) {
      const message = messageRow(messageId)
      if (!message) throw new CliInvalidRequestError('Question inconnue.')
      if (message.toWorkerId !== member(sessionId).workerId)
        throw new CliInvalidRequestError('Seul le worker destinataire répond à cette question.')
      settle(message, answer, 'agent')
      return { id: messageId, status: 'answered' as const }
    },
    // L'humain répond aux questions qui lui sont posées, et à celles des agents après l'escalade.
    answer({ messageId, answer }: IpcRequest<'runs:reply'>): Run[] {
      const message = messageRow(messageId)
      if (!message) throw new Error('Question inconnue.')
      if (message.toWorkerId !== null && message.status === 'pending')
        throw new Error('Question posée à un agent : répondez après l’escalade.')
      settle(message, answer.trim(), 'human')
      return list(runRow(message.runId).projectId)
    },
  }
}

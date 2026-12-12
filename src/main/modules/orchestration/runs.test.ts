import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeProject } from '../projects/registry'
import { migrate, openDatabase } from '../shell/db'
import { migrations } from '../shell/migrations'
import { createAgentQueue } from './agent-queue'
import { createRuns, type RunDeps } from './runs'

const PROJECT = '00000000-0000-4000-8000-000000000001'
let db: DatabaseSync
let send: ReturnType<typeof vi.fn<(sessionId: string, text: string) => Promise<'sent' | 'queued' | 'refused'>>>
let deps: Omit<RunDeps, 'changed' | 'humanNeeded'> & { changed: ReturnType<typeof vi.fn>; humanNeeded: ReturnType<typeof vi.fn> }

const addProject = () =>
  db.prepare("INSERT INTO projects (id, path, git_dir, name, added_at) VALUES (?, '/repo', '/repo/.git', 'p', 1)").run(PROJECT)

// Worker n sur la tâche n, son dernier essai dans la session s<n>.
function addWorker(n: number): void {
  db.prepare("INSERT INTO tasks (id, project_id, title, body, status) VALUES (?, ?, ?, '', 'doing')").run(n, PROJECT, `Tâche ${n}`)
  db.prepare(`INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'codex', '/w', 'working', 0, 0)`)
    .run(`s${n}`)
  db.prepare(`INSERT INTO workers (id, project_id, task_id, agent, branch, worktree_path, created_at)
    VALUES (?, ?, ?, 'codex', ?, '/w', 0)`).run(n, PROJECT, n, `feat/${n}-t`)
  db.prepare(`INSERT INTO worker_attempts (worker_id, session_id, status, started_at, updated_at)
    VALUES (?, ?, 'running', 0, 0)`).run(n, `s${n}`)
}

beforeEach(() => {
  vi.useFakeTimers()
  db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  addProject()
  for (const n of [1, 2, 3]) addWorker(n)
  send = vi.fn(async () => 'sent')
  // File simulée : un envoi par appel, dont l'état vient de `send`.
  const queue = { list: () => [], remove: vi.fn(), sendMany: async ([sessionId]: string[], body: string) => [{ sessionId: sessionId!, status: await send(sessionId!, body) }] }
  deps = { queue: queue as RunDeps['queue'], changed: vi.fn(), humanNeeded: vi.fn() }
})

afterEach(() => {
  vi.useRealTimers()
  db.close()
})

const create = () => createRuns(db, deps as unknown as RunDeps)
const withRun = () => {
  const runs = create()
  runs.create({ projectId: PROJECT, title: 'Lot', workerIds: [1, 2] })
  return runs
}

it('regroupe des workers du projet dans un run, un worker par run', () => {
  const runs = create()
  expect(runs.create({ projectId: PROJECT, title: 'Lot', workerIds: [1, 2] }))
    .toEqual([{ id: 1, title: 'Lot', workerIds: [1, 2], messages: [] }])
  expect(() => runs.create({ projectId: PROJECT, title: 'Autre', workerIds: [2, 3] })).toThrow(/déjà dans un run/)
  expect(() => runs.create({ projectId: PROJECT, title: 'Autre', workerIds: [9] })).toThrow(/inconnu/)
  expect(runs.list(PROJECT)).toHaveLength(1)
})

it('transmet la question au destinataire et rend sa réponse à l’agent qui attend', async () => {
  const runs = withRun()
  const asked = runs.ask('s1', { to: 2, question: 'Quel port ?', timeoutSeconds: 30 })
  await vi.advanceTimersByTimeAsync(0)
  expect(send).toHaveBeenCalledWith('s2', expect.stringContaining('Quel port ?'))
  expect(send.mock.calls[0]![1]).toContain('workflow-ultimate runs reply 1 ')

  expect(runs.reply('s2', { messageId: 1, answer: '5173' })).toEqual({ id: 1, status: 'answered' })
  expect(await asked).toEqual({ id: 1, status: 'answered', answer: '5173' })
  expect(send).toHaveBeenCalledTimes(1)
  expect(runs.list(PROJECT)[0]!.messages).toEqual([expect.objectContaining({
    fromWorkerId: 1, toWorkerId: 2, question: 'Quel port ?', status: 'answered', answer: '5173', answeredBy: 'agent',
  })])
  expect(deps.changed).toHaveBeenCalledWith(PROJECT)
})

it('pose une question à l’humain, qui répond depuis l’appli', async () => {
  const runs = withRun()
  const asked = runs.ask('s1', { to: 'human', question: 'On fusionne ?', timeoutSeconds: 30 })
  await vi.advanceTimersByTimeAsync(0)
  expect(send).not.toHaveBeenCalled()
  expect(deps.humanNeeded).toHaveBeenCalledWith('Lot', expect.stringContaining('On fusionne ?'))
  runs.answer({ messageId: 1, answer: 'Oui' })
  expect(await asked).toEqual({ id: 1, status: 'answered', answer: 'Oui' })
  expect(runs.list(PROJECT)[0]!.messages[0]!.answeredBy).toBe('human')
})

it('escalade à l’humain sans réponse au délai, puis livre la réponse tardive par la file de prompts', async () => {
  const runs = withRun()
  const asked = runs.ask('s1', { to: 2, question: 'Quel port ?', timeoutSeconds: 5 })
  await vi.advanceTimersByTimeAsync(5_000)
  expect(await asked).toEqual({ id: 1, status: 'escalated', reason: 'timeout' })
  expect(deps.humanNeeded).toHaveBeenCalledWith('Lot', expect.stringContaining('Quel port ?'))
  expect(runs.list(PROJECT)[0]!.messages[0]!.status).toBe('escalated')

  runs.answer({ messageId: 1, answer: '8080' })
  await vi.advanceTimersByTimeAsync(0)
  expect(send).toHaveBeenLastCalledWith('s1', expect.stringContaining('8080'))
  // Déjà répondue : le destinataire ne peut plus répondre.
  expect(() => runs.reply('s2', { messageId: 1, answer: 'tard' })).toThrow(/déjà/)
})

it('rend la main au délai d’une question à l’humain, qui peut encore répondre', async () => {
  const runs = withRun()
  const asked = runs.ask('s1', { to: 'human', question: 'On fusionne ?', timeoutSeconds: 5 })
  await vi.advanceTimersByTimeAsync(5_000)
  expect(await asked).toEqual({ id: 1, status: 'escalated', reason: 'timeout' })
  runs.answer({ messageId: 1, answer: 'Oui' })
  await vi.advanceTimersByTimeAsync(0)
  expect(send).toHaveBeenLastCalledWith('s1', expect.stringContaining('Oui'))
})

it('livre la réponse tardive par la file de prompts, nettoyée et encadrée comme un collage', async () => {
  const writePrompt = vi.fn(async () => {})
  deps.queue = createAgentQueue(db, { liveState: () => 'done', promptable: () => true, writePrompt }, vi.fn())
  const runs = withRun()
  const asked = runs.ask('s1', { to: 'human', question: 'Q ?', timeoutSeconds: 5 })
  await vi.advanceTimersByTimeAsync(5_000)
  await asked
  runs.answer({ messageId: 1, answer: 'a\x1b[201~\rb\x1b[200~\x1b[31mc' })
  await vi.advanceTimersByTimeAsync(0)
  expect(writePrompt).toHaveBeenCalledExactlyOnceWith('s1',
    '\x1b[200~Réponse de l’humain à ta question n°1 : a[201~b[200~[31mc\x1b[201~\r')
})

it('retire de la file la question répondue par l’humain, sans toucher aux autres prompts', async () => {
  let state: 'working' | 'done' = 'working'
  const writePrompt = vi.fn(async () => {})
  const queue = createAgentQueue(db,
    { liveState: () => state, promptable: () => state === 'done', writePrompt }, vi.fn())
  deps.queue = queue
  const runs = withRun()
  queue.add('s2', 'autre prompt')
  const asked = runs.ask('s1', { to: 2, question: 'Q ?', timeoutSeconds: 5 })
  await vi.advanceTimersByTimeAsync(5_000)
  expect(await asked).toMatchObject({ status: 'escalated' })
  runs.answer({ messageId: 1, answer: 'fait' })
  expect(queue.list().map(({ sessionId, body }) => [sessionId, body]))
    .toEqual([['s1', 'Réponse de l’humain à ta question n°1 : fait'], ['s2', 'autre prompt']])
  expect(runs.list(PROJECT)[0]!.messages[0]).toMatchObject({ question: 'Q ?', status: 'answered' })
  state = 'done'
  await queue.flush()
  const written = writePrompt.mock.calls as unknown as [string, string][]
  expect(written.map(([session, body]) => [session, body.includes('autre prompt')])).toEqual([['s1', false], ['s2', true]])
  expect(written.some(([, body]) => body.includes('Question n°1'))).toBe(false)
})

it('signale une réponse tardive enregistrée mais refusée par la file, worker demandeur arrêté', async () => {
  deps.queue = createAgentQueue(db, { liveState: () => undefined, promptable: () => true, writePrompt: vi.fn(async () => {}) }, vi.fn())
  const runs = withRun()
  const asked = runs.ask('s1', { to: 'human', question: 'Q ?', timeoutSeconds: 5 })
  await vi.advanceTimersByTimeAsync(5_000)
  await asked
  runs.answer({ messageId: 1, answer: 'tard' })
  await vi.advanceTimersByTimeAsync(0)
  const message = runs.list(PROJECT)[0]!.messages[0]!
  expect(message).toMatchObject({ status: 'answered', answer: 'tard', undelivered: true })
})

it('ne signale pas de non-livraison quand la file accepte la réponse tardive', async () => {
  const runs = withRun()
  const asked = runs.ask('s1', { to: 'human', question: 'Q ?', timeoutSeconds: 5 })
  await vi.advanceTimersByTimeAsync(5_000)
  await asked
  runs.answer({ messageId: 1, answer: 'ok' })
  await vi.advanceTimersByTimeAsync(0)
  expect(runs.list(PROJECT)[0]!.messages[0]!.undelivered).toBeUndefined()
})

it('termine l’attente au délai même si l’envoi de la question ne répond jamais', async () => {
  send.mockReturnValueOnce(new Promise(() => {}))
  const runs = withRun()
  let result: unknown
  void runs.ask('s1', { to: 2, question: 'Q ?', timeoutSeconds: 5 }).then((value) => { result = value })
  await vi.advanceTimersByTimeAsync(5_000)
  expect(result).toEqual({ id: 1, status: 'escalated', reason: 'timeout' })
})

it('escalade tout de suite si le destinataire est injoignable', async () => {
  send.mockResolvedValueOnce('refused')
  const runs = withRun()
  expect(await runs.ask('s1', { to: 2, question: 'Q ?', timeoutSeconds: 30 }))
    .toEqual({ id: 1, status: 'escalated', reason: 'unreachable' })
  expect(deps.humanNeeded).toHaveBeenCalled()
})

it('arrête d’attendre quand le client se déconnecte, et livre la réponse par la file', async () => {
  const runs = withRun()
  const gone = new AbortController()
  const asked = runs.ask('s1', { to: 2, question: 'Q ?', timeoutSeconds: 30 }, gone.signal)
  await vi.advanceTimersByTimeAsync(0)
  gone.abort()
  await expect(asked).rejects.toThrow()
  runs.reply('s2', { messageId: 1, answer: 'R' })
  await vi.advanceTimersByTimeAsync(0)
  expect(send).toHaveBeenLastCalledWith('s1', expect.stringContaining('R'))
})

it('refuse les questions hors run, à soi-même ou à un worker d’un autre run, et les réponses d’un autre agent', async () => {
  const runs = withRun()
  await expect(runs.ask('s3', { to: 1, question: 'Q', timeoutSeconds: 5 })).rejects.toThrow(/aucun run/)
  await expect(runs.ask('inconnue', { to: 1, question: 'Q', timeoutSeconds: 5 })).rejects.toThrow(/aucun run/)
  await expect(runs.ask('s1', { to: 1, question: 'Q', timeoutSeconds: 5 })).rejects.toThrow(/lui-même/)
  await expect(runs.ask('s1', { to: 3, question: 'Q', timeoutSeconds: 5 })).rejects.toThrow(/pas dans ce run/)
  void runs.ask('s1', { to: 2, question: 'Q', timeoutSeconds: 5 })
  await vi.advanceTimersByTimeAsync(0)
  expect(() => runs.reply('s1', { messageId: 1, answer: 'R' })).toThrow(/destinataire/)
  expect(() => runs.reply('s2', { messageId: 9, answer: 'R' })).toThrow(/inconnue/)
  // L'humain ne répond à la place d'un agent qu'après l'escalade.
  expect(() => runs.answer({ messageId: 1, answer: 'R' })).toThrow(/agent/)
})

it('montre à l’agent son run, ses workers et l’historique', async () => {
  const runs = withRun()
  void runs.ask('s1', { to: 'human', question: 'Q ?', timeoutSeconds: 5 })
  await vi.advanceTimersByTimeAsync(0)
  expect(runs.show('s2')).toEqual({
    id: 1, title: 'Lot', workerId: 2,
    workers: [
      { id: 1, taskId: 1, title: 'Tâche 1', agent: 'codex', branch: 'feat/1-t' },
      { id: 2, taskId: 2, title: 'Tâche 2', agent: 'codex', branch: 'feat/2-t' },
    ],
    messages: [expect.objectContaining({ id: 1, question: 'Q ?', status: 'pending' })],
  })
})

it('escalade au démarrage une question restée en attente', async () => {
  void withRun().ask('s1', { to: 2, question: 'Q', timeoutSeconds: 30 })
  await vi.advanceTimersByTimeAsync(0)
  expect(create().list(PROJECT)[0]!.messages[0]!.status).toBe('escalated')
})

it.each([2, 'human'] as const)('rend la main et libère le minuteur quand le projet est retiré (question à %s)', async (to) => {
  const runs = withRun()
  const asked = expect(runs.ask('s1', { to, question: 'Q ?', timeoutSeconds: 30 })).rejects.toThrow(/projet.*retiré/)
  await vi.advanceTimersByTimeAsync(0)
  removeProject(db, PROJECT)
  await asked
  expect(vi.getTimerCount()).toBe(0)
})

it('ne laisse pas une question supprimée toucher les suivantes', async () => {
  let refuse!: (status: 'refused') => void
  send.mockReturnValueOnce(new Promise((resolve) => { refuse = resolve }))
  const runs = withRun()
  const gone = new AbortController()
  const removed = expect(runs.ask('s1', { to: 2, question: 'Avant', timeoutSeconds: 30 }, gone.signal)).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(0)
  removeProject(db, PROJECT)
  await removed
  addProject()
  for (const n of [4, 5]) addWorker(n)
  runs.create({ projectId: PROJECT, title: 'Neuf', workerIds: [4, 5] })
  const asked = runs.ask('s4', { to: 5, question: 'Après', timeoutSeconds: 30 })

  // L'envoi refusé et la déconnexion de l'ancienne question arrivent après coup.
  refuse('refused')
  gone.abort()
  await vi.advanceTimersByTimeAsync(0)
  expect(runs.list(PROJECT)[0]!.messages).toEqual([expect.objectContaining({ id: 2, status: 'pending' })])
  expect(() => runs.answer({ messageId: 1, answer: 'vieux' })).toThrow(/inconnue/)
  runs.reply('s5', { messageId: 2, answer: 'R' })
  expect(await asked).toEqual({ id: 2, status: 'answered', answer: 'R' })
})

it('ne réattribue pas l’id d’une question supprimée, même après fermeture et réouverture de la base', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wu-runs-'))
  const reopen = () => {
    db.close()
    db = openDatabase(join(dir, 'wu.sqlite'), migrations)
  }
  try {
    reopen()
    addProject()
    for (const n of [1, 2]) addWorker(n)
    const runs = withRun()
    for (const question of ['Un', 'Deux']) void runs.ask('s1', { to: 'human', question, timeoutSeconds: 30 }).catch(() => {})
    await vi.advanceTimersByTimeAsync(0)
    removeProject(db, PROJECT)

    reopen()
    const restarted = create()
    addProject()
    for (const n of [4, 5]) addWorker(n)
    restarted.create({ projectId: PROJECT, title: 'Neuf', workerIds: [4, 5] })
    void restarted.ask('s4', { to: 'human', question: 'Après', timeoutSeconds: 30 })
    await vi.advanceTimersByTimeAsync(0)
    expect(restarted.list(PROJECT)[0]!.messages.map(({ id }) => id)).toEqual([3])
    expect(() => restarted.answer({ messageId: 2, answer: 'vieux' })).toThrow(/inconnue/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

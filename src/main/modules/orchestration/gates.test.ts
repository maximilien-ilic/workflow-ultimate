import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import { createGates, type GateDeps } from './gates'

const PROJECT = '00000000-0000-4000-8000-000000000001'
let db: DatabaseSync
let send: ReturnType<typeof vi.fn<(sessionId: string, text: string) => Promise<{ status: string; message?: string }>>>
let deps: { queue: GateDeps['queue']; changed: ReturnType<typeof vi.fn>; opened: ReturnType<typeof vi.fn> }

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
  db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  db.prepare("INSERT INTO projects (id, path, git_dir, name, added_at) VALUES (?, '/repo', '/repo/.git', 'Projet', 1)").run(PROJECT)
  addWorker(1)
  db.prepare(`INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('libre', 'codex', '/w', 'working', 0, 0)`).run()
  send = vi.fn(async () => ({ status: 'queued' }))
  const queue = { sendMany: async ([sessionId]: string[], body: string) => [{ sessionId: sessionId!, ...await send(sessionId!, body) }] }
  deps = { queue: queue as GateDeps['queue'], changed: vi.fn(), opened: vi.fn() }
})

afterEach(() => db.close())

const create = () => createGates(db, deps as unknown as GateDeps)
const opened = { question: 'Quelle base ?', options: ['SQLite', 'Postgres'] }

it('ouvre une porte pour le worker de la session, prévient l’humain et la liste comme bloquante', () => {
  const gates = create()
  expect(gates.open('s1', opened)).toEqual({ id: 1, status: 'open' })
  const gate = { id: 1, projectId: PROJECT, projectName: 'Projet', taskTitle: 'Tâche 1', ...opened, createdAt: expect.any(Number) }
  expect(gates.list()).toEqual([gate])
  expect(deps.opened).toHaveBeenCalledWith(gate)
  expect(deps.changed).toHaveBeenCalled()
})

it('refuse une porte hors d’un worker, et une seconde porte tant que la première attend', () => {
  const gates = create()
  expect(() => gates.open('libre', opened)).toThrow(/worker/)
  gates.open('s1', opened)
  expect(() => gates.open('s1', opened)).toThrow(/attend déjà/)
})

it('remet le choix de l’humain à l’agent par sa file de prompts et débloque la tâche', async () => {
  const gates = create()
  gates.open('s1', opened)
  await expect(gates.decide({ id: 1, option: 1 })).resolves.toEqual([])
  expect(send).toHaveBeenCalledWith('s1', expect.stringContaining('Postgres'))
  expect(send.mock.calls[0]![1]).toContain('Quelle base ?')
  expect(db.prepare('SELECT status, choice FROM decision_gates').get()).toEqual({ status: 'decided', choice: 'Postgres' })
  await expect(gates.decide({ id: 1, option: 0 })).rejects.toThrow(/déjà tranchée/)
  expect(send).toHaveBeenCalledTimes(1)
})

it('livre le choix à la session du dernier essai du worker', async () => {
  const gates = create()
  gates.open('s1', opened)
  db.prepare(`INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('s1b', 'codex', '/w', 'working', 0, 0)`).run()
  db.prepare("INSERT INTO worker_attempts (worker_id, session_id, status, started_at, updated_at) VALUES (1, 's1b', 'running', 0, 0)").run()
  await gates.decide({ id: 1, option: 0 })
  expect(send).toHaveBeenCalledWith('s1b', expect.stringContaining('SQLite'))
})

it('garde la porte ouverte si l’agent ne peut pas recevoir le choix', async () => {
  const gates = create()
  gates.open('s1', opened)
  send.mockResolvedValueOnce({ status: 'refused', message: 'Session fermée.' })
  await expect(gates.decide({ id: 1, option: 0 })).rejects.toThrow(/Session fermée/)
  expect(gates.list()).toHaveLength(1)
  send.mockRejectedValueOnce(new Error('Terminal perdu.'))
  await expect(gates.decide({ id: 1, option: 0 })).rejects.toThrow(/Terminal perdu/)
  expect(gates.list()).toHaveLength(1)
  await expect(gates.decide({ id: 1, option: 0 })).resolves.toEqual([])
})

it('compte une porte en cours d’envoi comme ouverte, et la rouvre sans doublon si l’envoi échoue', async () => {
  const gates = create()
  gates.open('s1', opened)
  let fail!: (result: { status: string; message?: string }) => void
  send.mockReturnValueOnce(new Promise((resolve) => { fail = resolve }))
  const deciding = gates.decide({ id: 1, option: 0 })
  expect(() => gates.open('s1', opened)).toThrow(/attend déjà/)
  await expect(gates.decide({ id: 1, option: 1 })).rejects.toThrow(/déjà tranchée/)
  fail({ status: 'refused', message: 'Session fermée.' })
  await expect(deciding).rejects.toThrow(/Session fermée/)
  expect(gates.list().map(({ id }) => id)).toEqual([1])
  expect(db.prepare("SELECT COUNT(*) AS n FROM decision_gates WHERE status = 'open'").get()).toEqual({ n: 1 })
})

it('rouvre au démarrage une porte restée en cours d’envoi', async () => {
  create().open('s1', opened)
  db.prepare("UPDATE decision_gates SET status = 'sending', choice = 'SQLite'").run()
  expect(create().list()).toHaveLength(1)
})

it('refuse une option ou une porte inconnue', async () => {
  const gates = create()
  gates.open('s1', opened)
  await expect(gates.decide({ id: 1, option: 2 })).rejects.toThrow(/Option inconnue/)
  await expect(gates.decide({ id: 9, option: 0 })).rejects.toThrow(/Porte inconnue/)
  expect(send).not.toHaveBeenCalled()
})

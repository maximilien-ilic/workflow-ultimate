import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import type { AgentState } from '../../../shared/ipc'
import { createAgentQueue } from './agent-queue'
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
  send = vi.fn(async () => ({ status: 'sent' }))
  const queue = {
    sendMany: async ([sessionId]: string[], body: string) => [{ sessionId: sessionId!, ...await send(sessionId!, body) }],
    list: () => [], remove: () => [], refusal: () => undefined, failure: () => undefined, wasDelivered: () => false, isPasting: () => false, watch: () => undefined, onChange: () => undefined,
  }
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

it('prévient les vues quand un envoi refusé rouvre la porte relue entre-temps', async () => {
  addWorker(2)
  const gates = create()
  gates.open('s1', opened)
  let fail!: (result: { status: string; message?: string }) => void
  send.mockReturnValueOnce(new Promise((resolve) => { fail = resolve }))
  const deciding = gates.decide({ id: 1, option: 0 })
  gates.open('s2', opened)
  expect(gates.list().map(({ id }) => id)).toEqual([2])
  deps.changed.mockClear()
  fail({ status: 'refused', message: 'Session fermée.' })
  await expect(deciding).rejects.toThrow(/Session fermée/)
  expect(deps.changed).toHaveBeenCalled()
  expect(gates.list().map(({ id }) => id)).toEqual([1, 2])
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

// Vraie file de prompts : le worker travaille (s1) quand l'humain tranche, puis le collage échoue ou l'essai se ferme.
function realQueue() {
  const states = new Map<string, AgentState>([['s1', 'working']])
  const writePrompt = vi.fn<(id: string, body: string) => Promise<void>>().mockResolvedValue()
  const agents = { liveState: (id: string) => states.get(id), promptable: (id: string) => states.get(id) === 'done', writePrompt }
  const queue = createAgentQueue(db, agents, () => undefined)
  const gates = createGates(db, { ...deps, queue } as unknown as GateDeps)
  gates.open('s1', opened)
  return { states, writePrompt, queue, gates }
}

it('garde le choix mis en file en envoi, puis le tranche une fois collé', async () => {
  const { states, writePrompt, queue, gates } = realQueue()
  await expect(gates.decide({ id: 1, option: 0 })).resolves.toEqual([])
  expect(queue.list()).toHaveLength(1)
  expect(db.prepare('SELECT status FROM decision_gates').get()).toEqual({ status: 'sending' })
  states.set('s1', 'done')
  await queue.flush()
  expect(writePrompt.mock.calls[0]![1]).toContain('SQLite')
  expect(gates.list()).toEqual([])
  expect(db.prepare('SELECT status FROM decision_gates').get()).toEqual({ status: 'decided' })
})

it('rouvre la porte avec le motif si le collage échoue, puis remet le choix au dernier essai sans second collage', async () => {
  const { states, writePrompt, queue, gates } = realQueue()
  await gates.decide({ id: 1, option: 0 })
  states.set('s1', 'done')
  writePrompt.mockRejectedValueOnce(new Error('Terminal perdu.'))
  await queue.flush()
  expect(gates.list()).toEqual([expect.objectContaining({ id: 1, reason: 'Terminal perdu.' })])
  expect(queue.list()).toEqual([])
  db.prepare(`INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('s1b', 'codex', '/w', 'done', 0, 0)`).run()
  db.prepare("INSERT INTO worker_attempts (worker_id, session_id, status, started_at, updated_at) VALUES (1, 's1b', 'running', 0, 0)").run()
  states.set('s1b', 'done')
  await expect(gates.decide({ id: 1, option: 0 })).resolves.toEqual([])
  expect(writePrompt.mock.calls.map(([id]) => id)).toEqual(['s1', 's1b'])
  expect(db.prepare('SELECT status FROM decision_gates').get()).toEqual({ status: 'decided' })
})

it('rouvre la porte quand l’essai est fermé ou relancé avant la remise, en retirant l’ancienne entrée', async () => {
  const { states, writePrompt, queue, gates } = realQueue()
  await gates.decide({ id: 1, option: 1 })
  states.delete('s1')
  expect(gates.list()).toEqual([expect.objectContaining({ id: 1, reason: expect.stringContaining('fermé') as string })])
  expect(queue.list()).toEqual([])
  expect(writePrompt).not.toHaveBeenCalled()
})

it('rouvre la porte quand un nouvel essai a remplacé la session de l’entrée en file', async () => {
  const { states, queue, gates } = realQueue()
  await gates.decide({ id: 1, option: 1 })
  db.prepare(`INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('s1b', 'codex', '/w', 'working', 0, 0)`).run()
  db.prepare("INSERT INTO worker_attempts (worker_id, session_id, status, started_at, updated_at) VALUES (1, 's1b', 'running', 0, 0)").run()
  states.set('s1b', 'working')
  expect(gates.list()).toEqual([expect.objectContaining({ id: 1, reason: expect.stringContaining('relancé') as string })])
  expect(queue.list()).toEqual([])
})

it('rouvre la porte avec un motif quand l’humain retire le choix de la file, sans le confondre avec un prompt orphelin de même texte', async () => {
  const { queue, gates } = realQueue()
  await gates.decide({ id: 1, option: 0 })
  const [entry] = queue.list()
  queue.add('s1', entry!.body)
  queue.remove(entry!.id)
  expect(gates.list()).toEqual([expect.objectContaining({ id: 1, reason: expect.stringContaining('retiré') as string })])
  expect(queue.list()).toHaveLength(1)
})

it('rouvre la porte et retire l’entrée quand l’humain modifie le choix dans la file', async () => {
  const { queue, gates } = realQueue()
  await gates.decide({ id: 1, option: 0 })
  queue.update(queue.list()[0]!.id, 'autre texte')
  expect(gates.list()).toEqual([expect.objectContaining({ id: 1, reason: expect.stringContaining('modifié') as string })])
  expect(queue.list()).toEqual([])
})

it('au démarrage, retire de la file le choix d’une porte en envoi avant de la rouvrir', async () => {
  const { queue, gates } = realQueue()
  await gates.decide({ id: 1, option: 0 })
  queue.add('s1', 'autre prompt')
  const restarted = createGates(db, { ...deps, queue } as unknown as GateDeps)
  expect(queue.list().map(({ body }) => body)).toEqual(['autre prompt'])
  expect(restarted.list()).toHaveLength(1)
  expect(gates.list()).toHaveLength(1)
})

it('ne laisse aucun intervalle où une porte en envoi n’est ni en cours d’envoi ni suivie dans la file', async () => {
  const prompts: { id: number; sessionId: string; body: string }[] = []
  let reread = 0
  const queue = {
    sendMany: async ([sessionId]: string[], body: string) => {
      prompts.push({ id: 7, sessionId: sessionId!, body })
      return [{ sessionId: sessionId!, status: 'queued' }]
    },
    // Lue pendant l'inscription de l'entrée : une relecture des portes à cet instant ne doit pas rouvrir la porte.
    list: () => { if (!reread++) gates.list(); return prompts },
    remove: () => [], refusal: () => undefined, failure: () => undefined, wasDelivered: () => false, isPasting: () => false, watch: () => undefined, onChange: () => undefined,
  }
  const gates = createGates(db, { ...deps, queue } as unknown as GateDeps)
  gates.open('s1', opened)
  await gates.decide({ id: 1, option: 0 })
  expect(db.prepare('SELECT status FROM decision_gates').get()).toEqual({ status: 'sending' })
})

it('libère la porte en envoi même si son entrée a déjà quitté la file avant l’inscription', async () => {
  const queue = {
    sendMany: async ([sessionId]: string[]) => [{ sessionId: sessionId!, status: 'queued' }],
    list: () => [], remove: () => [], refusal: () => undefined, failure: () => undefined, wasDelivered: () => false, isPasting: () => false, watch: () => undefined, onChange: () => undefined,
  }
  const gates = createGates(db, { ...deps, queue } as unknown as GateDeps)
  gates.open('s1', opened)
  await expect(gates.decide({ id: 1, option: 0 })).rejects.toThrow()
  expect(gates.list()).toEqual([expect.objectContaining({ id: 1, reason: expect.stringContaining('retiré') as string })])
})

it('au démarrage, garde un prompt de même texte mis en file pour une autre session', async () => {
  const { states, queue, gates } = realQueue()
  await gates.decide({ id: 1, option: 0 })
  const [entry] = queue.list()
  states.set('libre', 'working')
  queue.add('libre', entry!.body)
  const restarted = createGates(db, { ...deps, queue } as unknown as GateDeps)
  expect(queue.list()).toEqual([expect.objectContaining({ sessionId: 'libre', body: entry!.body })])
  expect(restarted.list()).toHaveLength(1)
})

it('au démarrage, ne retire que l’entrée du choix quand la même session a un prompt indépendant de même texte', async () => {
  const { queue, gates } = realQueue()
  await gates.decide({ id: 1, option: 0 })
  const [entry] = queue.list()
  queue.add('s1', entry!.body)
  const restarted = createGates(db, { ...deps, queue } as unknown as GateDeps)
  expect(queue.list()).toEqual([expect.objectContaining({ sessionId: 's1', body: entry!.body })])
  expect(queue.list()[0]!.id).not.toBe(entry!.id)
  expect(restarted.list()).toHaveLength(1)
})

// Le collage du choix a commencé : l'accusé PTY est différé jusqu'à l'appel de `ack`.
async function pastingChoice() {
  const real = realQueue()
  await real.gates.decide({ id: 1, option: 0 })
  let ack!: (error?: Error) => void
  real.writePrompt.mockImplementationOnce(() => new Promise((resolve, reject) => {
    ack = (error) => (error ? reject(error) : resolve())
  }))
  real.states.set('s1', 'done')
  const flushed = real.queue.flush()
  const status = () => (db.prepare('SELECT status FROM decision_gates').get() as { status: string }).status
  return { ...real, flushed, status, ack: (error?: Error) => ack(error) }
}

it('ne rouvre pas la porte quand le choix est retiré pendant son collage, puis la tranche une fois l’écriture confirmée', async () => {
  const { queue, gates, flushed, status, ack } = await pastingChoice()
  queue.remove(queue.list()[0]!.id)
  expect(gates.list()).toEqual([])
  expect(status()).toBe('sending')
  ack()
  await flushed
  expect(status()).toBe('decided')
  expect(gates.list()).toEqual([])
  expect(deps.opened).toHaveBeenCalledTimes(1)
})

it('ne rouvre pas la porte quand le choix est modifié pendant son collage, puis la tranche une fois l’écriture confirmée', async () => {
  const { queue, gates, flushed, status, ack } = await pastingChoice()
  queue.update(queue.list()[0]!.id, 'autre texte')
  expect(gates.list()).toEqual([])
  expect(status()).toBe('sending')
  ack()
  await flushed
  expect(status()).toBe('decided')
  expect(queue.list()).toEqual([])
})

it('rouvre la porte avec le motif de l’écriture refusée quand le choix a été retiré pendant son collage', async () => {
  const { queue, gates, flushed, status, ack } = await pastingChoice()
  queue.remove(queue.list()[0]!.id)
  ack(new Error('Terminal perdu.'))
  await flushed
  expect(status()).toBe('open')
  expect(gates.list()).toEqual([expect.objectContaining({ id: 1, reason: 'Terminal perdu.' })])
})

it('rouvre la porte avec le motif de l’écriture refusée quand le choix a été modifié pendant son collage', async () => {
  const { queue, gates, flushed, ack } = await pastingChoice()
  queue.update(queue.list()[0]!.id, 'autre texte')
  ack(new Error('Terminal perdu.'))
  await flushed
  expect(gates.list()).toEqual([expect.objectContaining({ id: 1, reason: 'Terminal perdu.' })])
  expect(queue.list()).toEqual([])
})

it('rouvre la porte avec le motif quand le choix est retiré pendant l’accusé d’une autre session, puis remet un nouveau choix', async () => {
  const { states, writePrompt, queue, gates } = realQueue()
  states.set('libre', 'done')
  queue.add('libre', 'autre prompt')
  let ack!: () => void
  writePrompt.mockImplementationOnce(() => new Promise<void>((resolve) => { ack = resolve }))
  const deciding = gates.decide({ id: 1, option: 0 })
  queue.remove(queue.list().find((item) => item.sessionId === 's1')!.id)
  deps.changed.mockClear()
  ack()
  await expect(deciding).resolves.toEqual([expect.objectContaining({ id: 1, reason: expect.stringContaining('retiré') as string })])
  expect(writePrompt).toHaveBeenCalledTimes(1)
  expect(deps.changed).toHaveBeenCalled()
  states.set('s1', 'done')
  await expect(gates.decide({ id: 1, option: 1 })).resolves.toEqual([])
  expect(writePrompt.mock.calls[1]![1]).toContain('Postgres')
  expect(db.prepare('SELECT status FROM decision_gates').get()).toEqual({ status: 'decided' })
})

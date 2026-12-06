import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { IpcChannel } from '../../../shared/ipc'

type Invoke = (event: IpcMainInvokeEvent, raw: unknown) => Promise<unknown>
const handlers = new Map<IpcChannel, Invoke>()

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() }, app: {}, BrowserWindow: class {} }))
// On garde la vraie validation zod ; seule la vérification de l'émetteur (testée dans shell) est neutralisée.
vi.mock('../shell/ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../shell/ipc')>()
  return {
    ...actual,
    handle: (channel: IpcChannel, fn: Parameters<typeof actual.validated>[1]) =>
      handlers.set(channel, actual.validated(channel, fn, () => true)),
  }
})
vi.mock('./github-sync', () => ({ syncIssues: vi.fn() }))
const { syncIssues } = await import('./github-sync')
const { migrate } = await import('../shell/db')
const { migrations } = await import('../shell/migrations')
const { registerTaskHandlers } = await import('./ipc')

const projectId = randomUUID()
let db: DatabaseSync
let tasks: ReturnType<typeof registerTaskHandlers>
const invoke = (channel: IpcChannel, raw: unknown) => handlers.get(channel)!({} as IpcMainInvokeEvent, raw)

beforeEach(() => {
  vi.mocked(syncIssues).mockReset()
  db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true })
  migrate(db, migrations)
  db.prepare('INSERT INTO projects (id, path, git_dir, name, added_at) VALUES (?, ?, ?, ?, ?)').run(
    projectId, '/repo', '/repo/.git', 'repo', 0,
  )
  tasks = registerTaskHandlers(db, { start: vi.fn(), isOpen: () => false, activeCount: () => 0, onSlotAvailable: vi.fn() })
})
afterEach(() => { tasks.close(); db.close() })

it('crée, édite puis déplace une tâche du projet', async () => {
  const [created] = (await invoke('tasks:create', { projectId, title: ' Tâche ', body: '' })) as { id: number }[]
  await invoke('tasks:update', { projectId, id: created!.id, title: 'Renommée', body: 'Corps' })
  await expect(invoke('tasks:move', { projectId, id: created!.id, status: 'doing' })).resolves.toEqual([
    { id: created!.id, title: 'Renommée', body: 'Corps', status: 'doing', issueNumber: null, issueUrl: null },
  ])
  await expect(invoke('tasks:list', { projectId })).resolves.toHaveLength(1)
})

it.each([
  ['un titre vide', 'tasks:create', { projectId, title: '  ', body: '' }],
  ['une colonne inconnue', 'tasks:move', { projectId, id: 1, status: 'archived' }],
  ['un projet qui n’est pas un uuid', 'tasks:list', { projectId: 'x' }],
  ['une limite nulle', 'settings:setAgentConcurrency', { max: 0 }],
  ['un agent inconnu', 'tasks:dispatch', { projectId, id: 1, agent: 'inconnu' }],
  ['un import sans projet valide', 'tasks:importIssues', { projectId: 'x' }],
] as const)('rejette %s', async (_label, channel, raw) => {
  await expect(invoke(channel, raw)).rejects.toThrow(/Requête IPC invalide/)
})

it('rejette un projet inconnu', async () => {
  await expect(invoke('tasks:list', { projectId: randomUUID() })).rejects.toThrow(/inconnu/)
})


it('partage un import en cours et accepte une nouvelle tentative après son échec', async () => {
  let fail!: (error: Error) => void
  vi.mocked(syncIssues).mockReturnValueOnce(new Promise<void>((_, reject) => { fail = reject }))
  const first = invoke('tasks:importIssues', { projectId })
  const second = invoke('tasks:importIssues', { projectId })
  const failed = Promise.allSettled([first, second])
  await Promise.resolve()
  try {
    expect(syncIssues).toHaveBeenCalledExactlyOnceWith(db, projectId)
  } finally {
    fail(new Error('GitHub indisponible'))
    await failed
  }
  expect(await failed).toEqual([
    { status: 'rejected', reason: new Error('GitHub indisponible') },
    { status: 'rejected', reason: new Error('GitHub indisponible') },
  ])
  vi.mocked(syncIssues).mockResolvedValueOnce(undefined)
  await expect(invoke('tasks:importIssues', { projectId })).resolves.toEqual([])
  expect(syncIssues).toHaveBeenCalledTimes(2)
})

it('retourne seulement les titres liés aux sessions UUID demandées', async () => {
  const sessionId = randomUUID()
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'codex', '/repo', 'done', 1, 1)").run(sessionId)
  db.prepare("INSERT INTO tasks (project_id, title, body, status, agent_session_id) VALUES (?, 'Ville', 'Privé', 'done', ?)").run(projectId, sessionId)
  await expect(invoke('tasks:sessionTitles', { sessionIds: [randomUUID(), sessionId] })).resolves.toEqual({ [sessionId]: 'Ville' })
  await expect(invoke('tasks:sessionTitles', { sessionIds: [] })).resolves.toEqual({})
})

it.each([
  { sessionIds: ['invalide'] },
  { sessionIds: Array.from({ length: 201 }, () => randomUUID()) },
  { sessionIds: [], extra: true },
])('refuse une demande de titres hors contrat', async (request) => {
  await expect(invoke('tasks:sessionTitles', request)).rejects.toThrow(/Requête IPC invalide/)
})

it('expose le modèle de l’agent dans les détails de carte quand il est connu', async () => {
  const [task] = (await invoke('tasks:create', { projectId, title: 'Tâche', body: '' })) as { id: number }[]
  db.prepare(`INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at, model)
    VALUES ('s1', 'claude-code', '/repo', 'working', 0, 0, 'opus')`).run()
  db.prepare("UPDATE tasks SET agent_session_id = 's1', agent_branch = 'feat/x' WHERE id = ?").run(task!.id)
  const details = (await invoke('tasks:cardDetails', { projectId })) as Record<number, { agent: unknown }>
  expect(details[task!.id]!.agent).toEqual({ id: 's1', kind: 'claude-code', state: 'working', model: 'opus' })
})

it('relit la PR fusionnée d’une tâche terminée en base, sans cache, et la masque hors de « Fini »', async () => {
  const [task] = (await invoke('tasks:create', { projectId, title: 'Tâche', body: '' })) as { id: number }[]
  db.prepare(`INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at)
    VALUES ('s1', 'codex', '/repo', 'done', 0, 0)`).run()
  db.prepare(`UPDATE tasks SET agent_session_id = 's1', agent_branch = 'feat/x', status = 'done', pr_number = 9, pr_ci = 'pass'
    WHERE id = ?`).run(task!.id)
  const details = async () =>
    ((await invoke('tasks:cardDetails', { projectId })) as Record<number, { pullRequest: unknown }>)[task!.id]!.pullRequest
  expect(await details()).toEqual({ number: 9, state: 'MERGED', ci: 'pass' })
  db.prepare("UPDATE tasks SET status = 'doing' WHERE id = ?").run(task!.id)
  expect(await details()).toBeNull()
})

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
vi.mock('./mission', () => ({ readMission: vi.fn(async () => null), readMissionBoss: vi.fn(async () => null) }))
vi.mock('./task-progress', () => ({ readTaskProgress: vi.fn(async () => new Map([['feat/x', 'En cours : tests écrits']])) }))
const { syncIssues } = await import('./github-sync')
const { readMission, readMissionBoss } = await import('./mission')
const registry = await import('../projects/registry')
const pullRequests = await import('../review/pull-request')
const { migrate } = await import('../shell/db')
const { migrations } = await import('../shell/migrations')
const { registerTaskHandlers } = await import('./ipc')

const projectId = randomUUID()
let db: DatabaseSync
let tasks: ReturnType<typeof registerTaskHandlers>
const invoke = (channel: IpcChannel, raw: unknown) => handlers.get(channel)!({} as IpcMainInvokeEvent, raw)

const register = (onMerged?: (projectId: string) => void) =>
  registerTaskHandlers(db, { start: vi.fn(), isOpen: () => false, activeCount: () => 0, onSlotAvailable: vi.fn() }, onMerged)

beforeEach(() => {
  vi.mocked(syncIssues).mockReset()
  db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true })
  migrate(db, migrations)
  db.prepare('INSERT INTO projects (id, path, git_dir, name, added_at) VALUES (?, ?, ?, ?, ?)').run(
    projectId, '/repo', '/repo/.git', 'repo', 0,
  )
  tasks = register()
})
afterEach(() => {
  tasks.close()
  db.close()
  vi.restoreAllMocks()
})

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

it('relit la PR après une fusion et la recréation du suivi sur la même base', async () => {
  const [task] = (await invoke('tasks:create', { projectId, title: 'Tâche', body: '' })) as { id: number }[]
  tasks.close()
  db.prepare(`INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at)
    VALUES ('s1', 'codex', '/repo', 'done', 0, 0)`).run()
  db.prepare("UPDATE tasks SET agent_session_id = 's1', agent_branch = 'feat/x', status = 'doing' WHERE id = ?").run(task!.id)

  vi.spyOn(registry, 'checkedProjectPath').mockResolvedValue('/repo')
  vi.spyOn(pullRequests, 'resolveBranchPullRequestRepository').mockResolvedValue('test/repo')
  const mergedPr = { number: 9, state: 'MERGED', ci: 'pass' } as const
  const fetchPr = vi.spyOn(pullRequests, 'readBranchPullRequest').mockResolvedValue(mergedPr)
  const onMerged = vi.fn()
  tasks = register(onMerged)
  await vi.waitFor(() => expect(onMerged).toHaveBeenCalledExactlyOnceWith(projectId))
  expect(db.prepare('SELECT status FROM tasks WHERE id = ?').get(task!.id)).toEqual({ status: 'done' })
  tasks.close()

  tasks = register()
  const details = async () =>
    ((await invoke('tasks:cardDetails', { projectId })) as Record<number, { pullRequest: unknown }>)[task!.id]!.pullRequest
  expect(await details()).toEqual(mergedPr)
  expect(fetchPr).toHaveBeenCalledExactlyOnceWith('/repo', 'feat/x', 0, 'test/repo')

  await invoke('tasks:move', { projectId, id: task!.id, status: 'doing' })
  expect(await details()).toBeNull()
})

it('ajoute la ligne d’avancement du dossier de tâche aux détails de carte quand elle existe', async () => {
  await invoke('tasks:create', { projectId, title: 'A', body: '' })
  const [first, second] = (await invoke('tasks:create', { projectId, title: 'B', body: '' })) as { id: number }[]
  db.prepare("UPDATE tasks SET agent_branch = 'feat/x' WHERE id = ?").run(first!.id)
  db.prepare("UPDATE tasks SET agent_branch = 'feat/y' WHERE id = ?").run(second!.id)
  const details = (await invoke('tasks:cardDetails', { projectId })) as Record<number, { progress?: string }>
  expect(details[first!.id]!.progress).toBe('En cours : tests écrits')
  expect(details[second!.id]).not.toHaveProperty('progress')
})

it('lit docs/MISSION.md à la racine du projet enregistré et refuse un projet inconnu', async () => {
  const mission = { vision: 'V', antiVision: 'A', mission: 'M', bossTitle: '' }
  vi.mocked(readMission).mockResolvedValueOnce(mission)
  expect(await invoke('mission:read', { projectId })).toEqual(mission)
  expect(readMission).toHaveBeenCalledWith('/repo')
  await expect(invoke('mission:read', { projectId: randomUUID() })).rejects.toThrow()
})

it('cherche le boss à part, pour un projet enregistré et une requête valide seulement', async () => {
  const boss = { title: 'Jalon', open: 1, closed: 2 }
  vi.mocked(readMissionBoss).mockResolvedValueOnce(boss)
  expect(await invoke('mission:boss', { projectId })).toEqual(boss)
  expect(readMissionBoss).toHaveBeenCalledWith('/repo')
  await expect(invoke('mission:boss', { projectId: randomUUID() })).rejects.toThrow()
  await expect(invoke('mission:boss', { projectId, title: 'x' })).rejects.toThrow()
})

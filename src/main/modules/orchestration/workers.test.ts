import { DatabaseSync } from 'node:sqlite'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentSession, AgentState } from '../../../shared/ipc'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import type { DispatchRequest } from './task-dispatch'
import { createWorkers, WORKER_CLOSE_TIMEOUT_MS, WORKER_FORCE_KILL_TIMEOUT_MS, type WorkerDeps } from './workers'

vi.mock('electron', () => ({}))

const PROJECT = '00000000-0000-4000-8000-000000000001'
const WORKTREE = '/worktrees/feat-1-tache'
const owner = {} as WebContents
let db: DatabaseSync
let deps: { [K in keyof WorkerDeps]: ReturnType<typeof vi.fn> }
let terminals: string[]

function addSession(id: string, agent: AgentSession['agent'], externalId: string | null = null): AgentSession {
  db.prepare(`INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at, external_id)
    VALUES (?, ?, ?, 'starting', 0, 0, ?)`).run(id, agent, WORKTREE, externalId)
  return { id, agent, cwd: WORKTREE, state: 'starting', terminalId: null, updatedAt: 0 }
}

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  db.prepare("INSERT INTO projects (id, path, git_dir, name, added_at) VALUES (?, '/repo', '/repo/.git', 'p', 1)").run(PROJECT)
  db.prepare("INSERT INTO tasks (id, project_id, title, body, status) VALUES (1, ?, 'Tâche', '', 'todo')").run(PROJECT)
  terminals = []
  deps = {
    dispatch: vi.fn(async (request: DispatchRequest) => {
      terminals.push(request.terminalId!)
      addSession('s1', request.agent)
      db.prepare("UPDATE tasks SET agent_session_id = 's1', agent_branch = 'feat/1-tache', status = 'doing' WHERE id = ?")
        .run(request.id)
    }),
    start: vi.fn(async ({ terminalId }: { terminalId: string }) => {
      terminals.push(terminalId)
      return addSession('s2', 'codex')
    }),
    resume: vi.fn(async (sessionId: string, { terminalId }: { terminalId: string }) => {
      terminals.push(terminalId)
      return { id: sessionId, agent: 'claude-code', cwd: WORKTREE, state: 'starting', terminalId, updatedAt: 0 }
    }),
    isOpen: vi.fn(() => false),
    kill: vi.fn(),
    forceKill: vi.fn(),
    announce: vi.fn(),
  }
})

const create = () => createWorkers(db, deps as unknown as WorkerDeps)
const state = (id: string, value: AgentState, terminalId: string | null = null): AgentSession =>
  ({ id, agent: 'claude-code', cwd: WORKTREE, state: value, terminalId, updatedAt: 0 })

it('démarre un worker sur une tâche dans le worktree de sa branche', async () => {
  const workers = create()
  const [worker] = await workers.start({ projectId: PROJECT, taskId: 1, agent: 'claude-code' }, owner)

  expect(deps.dispatch).toHaveBeenCalledWith(expect.objectContaining({ projectId: PROJECT, id: 1, agent: 'claude-code' }), owner)
  expect(worker).toEqual({
    id: expect.any(Number), taskId: 1, agent: 'claude-code', branch: 'feat/1-tache', worktreePath: WORKTREE,
    status: 'running', attempts: [{ id: expect.any(Number), sessionId: 's1', status: 'running', startedAt: expect.any(Number) }],
  })
})

it('lit la sortie sans séquences de terminal, puis la garde après la fin du processus', async () => {
  const workers = create()
  const [worker] = await workers.start({ projectId: PROJECT, taskId: 1, agent: 'claude-code' }, owner)
  const attemptId = worker!.attempts[0]!.id
  workers.onOutput(terminals[0]!, '\x1b[32mBonjour\x1b[0m\r\n\x1b]0;titre\x07Fin')
  workers.onOutput('autre-terminal', 'ignoré')

  expect(workers.output(attemptId)).toBe('Bonjour\nFin')
  workers.onExit(terminals[0]!)
  workers.onOutput(terminals[0]!, 'après la fin')
  expect(create().output(attemptId)).toBe('Bonjour\nFin')
})

it('rapporte done quand l’agent a fini et failed sur une erreur', async () => {
  const workers = create()
  await workers.start({ projectId: PROJECT, taskId: 1, agent: 'claude-code' }, owner)

  workers.onSessionState(state('s1', 'done'))
  expect(workers.list(PROJECT)[0]!.status).toBe('done')
  workers.onSessionState(state('s1', 'working'))
  expect(workers.list(PROJECT)[0]!.status).toBe('running')
  workers.onSessionState(state('s1', 'error'))
  expect(workers.list(PROJECT)[0]!.status).toBe('failed')
})

it('arrête un worker en cours : il reste arrêté quand son processus meurt', async () => {
  const workers = create()
  const [worker] = await workers.start({ projectId: PROJECT, taskId: 1, agent: 'claude-code' }, owner)
  deps.isOpen.mockReturnValue(true)

  const stopped = workers.stop(worker!.id)
  expect(deps.kill).toHaveBeenCalledWith(terminals[0])
  workers.onSessionState(state('s1', 'error'))
  workers.onExit(terminals[0]!)
  await stopped
  expect(workers.list(PROJECT)[0]!.status).toBe('stopped')
  deps.isOpen.mockReturnValue(false)
  expect(() => workers.stop(worker!.id)).toThrow(/ne tourne pas/)
})

it('arrête un worker qui a fini son tour mais dont l’agent reste ouvert', async () => {
  const workers = create()
  const [worker] = await workers.start({ projectId: PROJECT, taskId: 1, agent: 'claude-code' }, owner)
  workers.onSessionState(state('s1', 'done'))
  deps.isOpen.mockReturnValue(true)

  const stopped = workers.stop(worker!.id)
  expect(deps.kill).toHaveBeenCalledWith(terminals[0])
  workers.onExit(terminals[0]!)
  await stopped
})

it('relance Claude Code en reprenant sa session dans le même worktree et garde l’essai précédent', async () => {
  const workers = create()
  const [worker] = await workers.start({ projectId: PROJECT, taskId: 1, agent: 'claude-code' }, owner)
  workers.onOutput(terminals[0]!, 'premier essai')
  workers.onSessionState(state('s1', 'error'))
  workers.onExit(terminals[0]!)

  const [retried] = await workers.retry(worker!.id, owner)

  expect(deps.resume).toHaveBeenCalledWith('s1', expect.objectContaining({ prompt: expect.stringContaining('Tâche') }), owner)
  expect(deps.start).not.toHaveBeenCalled()
  expect(retried!.attempts.map(({ sessionId, status }) => ({ sessionId, status }))).toEqual([
    { sessionId: 's1', status: 'failed' }, { sessionId: 's1', status: 'running' },
  ])
  expect(workers.output(retried!.attempts[0]!.id)).toBe('premier essai')
  expect(deps.announce).toHaveBeenCalledWith(owner, expect.objectContaining({ terminalId: terminals[1], branch: 'feat/1-tache' }))
  workers.onSessionState(state('s1', 'done'))
  expect(workers.list(PROJECT)[0]!.attempts.map(({ status }) => status)).toEqual(['failed', 'done'])
})

it('relance Codex sans thread connu dans une nouvelle session du même worktree', async () => {
  const workers = create()
  const [worker] = await workers.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, owner)
  workers.onSessionState(state('s1', 'error'))

  const [retried] = await workers.retry(worker!.id, owner)

  expect(deps.start).toHaveBeenCalledWith(expect.objectContaining({ cwd: WORKTREE, agent: 'codex' }), owner)
  expect(retried!.attempts.map(({ sessionId }) => sessionId)).toEqual(['s1', 's2'])
  expect(db.prepare('SELECT agent_session_id AS id FROM tasks WHERE id = 1').get()).toEqual({ id: 's2' })
})

it('refuse de relancer un worker en cours', async () => {
  const workers = create()
  const [worker] = await workers.start({ projectId: PROJECT, taskId: 1, agent: 'claude-code' }, owner)
  await expect(workers.retry(worker!.id, owner)).rejects.toThrow(/Arrêtez/)
  expect(deps.resume).not.toHaveBeenCalled()
})

it('relance un essai terminé dont le terminal reste ouvert après l’avoir fermé', async () => {
  const workers = create()
  const [worker] = await workers.start({ projectId: PROJECT, taskId: 1, agent: 'claude-code' }, owner)
  workers.onSessionState(state('s1', 'done'))
  deps.isOpen.mockReturnValue(true)

  const retried = workers.retry(worker!.id, owner)
  expect(deps.kill).toHaveBeenCalledWith(terminals[0])
  await Promise.resolve()
  expect(deps.resume).not.toHaveBeenCalled()
  // Le processus tué sort en erreur : l'essai terminé le reste.
  deps.isOpen.mockReturnValue(false)
  workers.onSessionState(state('s1', 'error'))
  workers.onExit(terminals[0]!)

  const [after] = await retried
  expect(deps.resume).toHaveBeenCalledWith('s1', expect.anything(), owner)
  expect(after!.attempts.map(({ status }) => status)).toEqual(['done', 'running'])
})

afterEach(() => { vi.useRealTimers() })

async function finishedAndOpen() {
  vi.useFakeTimers()
  const workers = create()
  const [worker] = await workers.start({ projectId: PROJECT, taskId: 1, agent: 'claude-code' }, owner)
  workers.onSessionState(state('s1', 'done'))
  deps.isOpen.mockReturnValue(true)
  return { workers, id: worker!.id }
}

it('attend la sortie du terminal avant de marquer le worker arrêté', async () => {
  const { workers, id } = await finishedAndOpen()
  workers.onSessionState(state('s1', 'working'))
  const stopped = workers.stop(id)

  expect(workers.list(PROJECT)[0]!.status).toBe('running')
  workers.onExit(terminals[0]!)
  const [after] = await stopped
  expect(after!.status).toBe('stopped')
  expect(deps.forceKill).not.toHaveBeenCalled()
})

it('arrête de force un worker qui ignore le premier signal et attend sa sortie', async () => {
  const { workers, id } = await finishedAndOpen()
  workers.onSessionState(state('s1', 'working'))
  const stopped = workers.stop(id)

  await vi.advanceTimersByTimeAsync(WORKER_CLOSE_TIMEOUT_MS)
  expect(deps.forceKill).toHaveBeenCalledWith(terminals[0])
  expect(workers.list(PROJECT)[0]!.status).toBe('running')
  workers.onExit(terminals[0]!)
  const [after] = await stopped
  expect(after!.status).toBe('stopped')
})

it('signale l’échec si le terminal survit à l’arrêt forcé et permet de réessayer', async () => {
  const { workers, id } = await finishedAndOpen()
  workers.onSessionState(state('s1', 'working'))
  const stopped = expect(workers.stop(id)).rejects.toThrow(/tourne encore malgré l’arrêt forcé/)

  await vi.advanceTimersByTimeAsync(WORKER_CLOSE_TIMEOUT_MS + WORKER_FORCE_KILL_TIMEOUT_MS)
  await stopped
  expect(workers.list(PROJECT)[0]!.status).toBe('running')

  const secondStop = workers.stop(id)
  workers.onExit(terminals[0]!)
  const [after] = await secondStop
  expect(after!.status).toBe('stopped')
})

it('tue le groupe d’un terminal qui ignore le premier signal, puis relance', async () => {
  const { workers, id } = await finishedAndOpen()
  const retried = workers.retry(id, owner)

  await vi.advanceTimersByTimeAsync(WORKER_CLOSE_TIMEOUT_MS)
  expect(deps.forceKill).toHaveBeenCalledWith(terminals[0])
  expect(deps.resume).not.toHaveBeenCalled()
  deps.isOpen.mockReturnValue(false)
  workers.onExit(terminals[0]!)

  const [after] = await retried
  expect(deps.resume).toHaveBeenCalledOnce()
  expect(after!.attempts.map(({ status }) => status)).toEqual(['done', 'running'])
})

it('refuse la relance si le terminal survit à l’arrêt forcé', async () => {
  const { workers, id } = await finishedAndOpen()
  const retried = expect(workers.retry(id, owner)).rejects.toThrow(/arrêt forcé/)

  await vi.advanceTimersByTimeAsync(WORKER_CLOSE_TIMEOUT_MS + WORKER_FORCE_KILL_TIMEOUT_MS)
  await retried
  expect(deps.resume).not.toHaveBeenCalled()
})

it('marque en échec les essais interrompus par le redémarrage de l’appli', async () => {
  await create().start({ projectId: PROJECT, taskId: 1, agent: 'claude-code' }, owner)
  expect(create().list(PROJECT)[0]!.status).toBe('failed')
})

it('n’enregistre aucun worker si le lancement échoue', async () => {
  deps.dispatch.mockRejectedValueOnce(new Error('Cette tâche a déjà été prise en charge.'))
  const workers = create()
  await expect(workers.start({ projectId: PROJECT, taskId: 1, agent: 'claude-code' }, owner)).rejects.toThrow(/prise en charge/)
  expect(workers.list(PROJECT)).toEqual([])
})

const relink = (sessionId: string) => db.prepare('UPDATE tasks SET agent_session_id = ? WHERE id = 1').run(sessionId)
const linkedSession = () => (db.prepare('SELECT agent_session_id AS id FROM tasks WHERE id = 1').get() as { id: string }).id

it('refuse la relance avant tout lancement si la tâche est liée à une autre session', async () => {
  const workers = create()
  const [worker] = await workers.start({ projectId: PROJECT, taskId: 1, agent: 'claude-code' }, owner)
  workers.onSessionState(state('s1', 'error'))
  addSession('s3', 'codex')
  relink('s3')

  await expect(workers.retry(worker!.id, owner)).rejects.toThrow(/autre session/)
  expect(deps.resume).not.toHaveBeenCalled()
  expect(deps.start).not.toHaveBeenCalled()
  expect(linkedSession()).toBe('s3')
})

it('garde le lien concurrent et ferme l’agent lancé si la tâche change de session pendant la relance', async () => {
  const workers = create()
  const [worker] = await workers.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, owner)
  workers.onSessionState(state('s1', 'error'))
  addSession('s3', 'codex')
  deps.start.mockImplementationOnce(async ({ terminalId }: { terminalId: string }) => {
    terminals.push(terminalId)
    relink('s3')
    return addSession('s2', 'codex')
  })
  deps.kill.mockImplementation((terminalId: string) => workers.onExit(terminalId))

  await expect(workers.retry(worker!.id, owner)).rejects.toThrow(/autre session/)
  expect(deps.kill).toHaveBeenCalledWith(terminals[1])
  expect(deps.announce).not.toHaveBeenCalled()
  expect(linkedSession()).toBe('s3')
  expect(workers.list(PROJECT)[0]!.attempts).toHaveLength(1)
})

it('force l’arrêt du terminal lancé pour rien quand la tâche change de session et qu’il ignore le premier signal', async () => {
  const workers = create()
  const [worker] = await workers.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, owner)
  workers.onSessionState(state('s1', 'error'))
  addSession('s3', 'codex')
  deps.start.mockImplementationOnce(async ({ terminalId }: { terminalId: string }) => {
    terminals.push(terminalId)
    relink('s3')
    return addSession('s2', 'codex')
  })
  vi.useFakeTimers()
  const retried = expect(workers.retry(worker!.id, owner)).rejects.toThrow(/autre session/)

  await vi.advanceTimersByTimeAsync(WORKER_CLOSE_TIMEOUT_MS)
  expect(deps.forceKill).toHaveBeenCalledWith(terminals[1])
  workers.onExit(terminals[1]!)
  await retried
  expect(deps.announce).not.toHaveBeenCalled()
})

it('signale l’échec si le terminal lancé pour rien survit à l’arrêt forcé', async () => {
  const workers = create()
  const [worker] = await workers.start({ projectId: PROJECT, taskId: 1, agent: 'codex' }, owner)
  workers.onSessionState(state('s1', 'error'))
  addSession('s3', 'codex')
  deps.start.mockImplementationOnce(async ({ terminalId }: { terminalId: string }) => {
    terminals.push(terminalId)
    relink('s3')
    return addSession('s2', 'codex')
  })
  vi.useFakeTimers()
  const retried = expect(workers.retry(worker!.id, owner)).rejects.toThrow(/arrêt forcé/)

  await vi.advanceTimersByTimeAsync(WORKER_CLOSE_TIMEOUT_MS + WORKER_FORCE_KILL_TIMEOUT_MS)
  await retried
})

it('ne verrouille pas le worker si le terminal de l’essai est introuvable à l’arrêt', async () => {
  const { workers, id } = await finishedAndOpen()
  workers.onExit(terminals[0]!)

  expect(() => workers.stop(id)).toThrow(/introuvable/)
  expect(() => workers.stop(id)).toThrow(/introuvable/)
})

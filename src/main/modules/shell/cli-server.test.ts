import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentSession } from '../../../shared/ipc'
import { addProject } from '../projects/registry'
import { createTasks } from '../orchestration/tasks'
import { cliHandlers, startCliSocket } from './cli-server'
import { migrate } from './db'
import { migrations } from './migrations'

let dir: string
let repo: string
let db: DatabaseSync
const terminals = { list: vi.fn(() => [{ id: 't1', cwd: '/wt', pid: 7 }]) }
const sessionByHook = vi.fn<(hookId: string) => AgentSession | undefined>()
const handle = () => cliHandlers(db, { terminals, agents: { sessionByHook } })
const session = (cwd: string): AgentSession => ({
  id: 's1', agent: 'claude-code', cwd, state: 'working', terminalId: 't1', updatedAt: 1,
})

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-cli-server-')))
  repo = join(dir, 'app')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: repo })
  db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  sessionByHook.mockReset()
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

it('liste projets, worktrees, terminaux et tâches avec leur projet', async () => {
  const project = await addProject(db, repo)
  const task = createTasks(db).create(project.id, { title: 'Écrire la CLI', body: '' })

  await expect(handle()({ command: 'projects.list' })).resolves.toEqual([project])
  await expect(handle()({ command: 'terminals.list' })).resolves.toEqual([{ id: 't1', cwd: '/wt', pid: 7 }])
  await expect(handle()({ command: 'worktrees.list' })).resolves.toEqual([
    { projectId: project.id, path: repo, branch: 'main', main: true },
  ])
  await expect(handle()({ command: 'tasks.list', projectId: project.id })).resolves.toEqual([
    { projectId: project.id, ...task },
  ])
})

it('refuse un projet inconnu', async () => {
  await expect(handle()({ command: 'tasks.list', projectId: 'inconnu' })).rejects.toThrow(/inconnu/)
  await expect(handle()({ command: 'worktrees.list', projectId: 'inconnu' })).rejects.toThrow(/inconnu/)
})

it('omet sans --project un projet dont le dépôt a disparu, mais le signale avec --project', async () => {
  const project = await addProject(db, repo)
  rmSync(repo, { recursive: true, force: true })

  await expect(handle()({ command: 'worktrees.list' })).resolves.toEqual([])
  await expect(handle()({ command: 'worktrees.list', projectId: project.id })).rejects.toThrow()
})

it('donne le contexte de l’agent courant : session, projet de son dossier et tâche liée', async () => {
  const project = await addProject(db, repo)
  sessionByHook.mockReturnValue(session(repo))
  await expect(handle()({ command: 'context', sessionId: 'hook' })).resolves.toEqual({
    session: session(repo), project, task: null,
  })
  expect(sessionByHook).toHaveBeenCalledWith('hook')

  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('s1', 'claude-code', ?, 'working', 1, 1)").run(repo)
  const task = createTasks(db).create(project.id, { title: 'Tâche', body: 'détail' })
  db.prepare('UPDATE tasks SET agent_session_id = ? WHERE id = ?').run('s1', task.id)
  await expect(handle()({ command: 'context', sessionId: 'hook' })).resolves.toEqual({
    session: session(repo), project, task: { projectId: project.id, ...task },
  })
})

it('refuse le contexte d’une session inconnue ou hors projet', async () => {
  await expect(handle()({ command: 'context', sessionId: 'hook' })).rejects.toThrow(/inconnue/)
  sessionByHook.mockReturnValue(session(dir))
  await expect(handle()({ command: 'context', sessionId: 'hook' })).resolves.toMatchObject({ project: null, task: null })
})

it.each([
  ['pas du JSON', 'Requête CLI illisible'],
  [JSON.stringify({ command: 'projects.remove' }), 'Requête CLI invalide'],
  [JSON.stringify({ command: 'projects.list', extra: 1 }), 'Requête CLI invalide'],
])('répond par une erreur à une requête invalide (%s)', async (line, error) => {
  const path = join(dir, 'cli.sock')
  const handler = vi.fn()
  const socket = await startCliSocket(path, handler, vi.fn())
  try {
    const response = await new Promise<string>((resolve, reject) => {
      const client = createConnection(path, () => client.write(line + '\n'))
      let body = ''
      client.on('data', (chunk) => (body += chunk))
      client.once('end', () => resolve(body))
      client.once('error', reject)
    })
    expect(JSON.parse(response)).toEqual({ ok: false, error })
    expect(handler).not.toHaveBeenCalled()
  } finally {
    await socket.close()
  }
})

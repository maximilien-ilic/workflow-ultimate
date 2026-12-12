import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentSession, PromptSendResult, QueuedPrompt } from '../../../shared/ipc'
import { addProject } from '../projects/registry'
import { addLink, linkedPaths } from '../projects/workspace-links'
import { createTasks } from '../orchestration/tasks'
import { CliForbiddenError } from './cli-errors'
import { CliInvalidRequestError, CliNotFoundError, cliHandlers, startCliSocket, type CliRequest } from './cli-server'
import { migrate } from './db'
import { MAX_LINK_URL_LENGTH } from '../../../shared/workspace-link'
import { migrations } from './migrations'
import { createAgentQueue } from '../orchestration/agent-queue'

let dir: string
let repo: string
let db: DatabaseSync
const terminals = {
  list: vi.fn(() => [{ id: 't1', cwd: '/wt', pid: 7 }]),
  activity: vi.fn((id: string) => (id === 't1' ? { lastOutputAt: 0, exitCode: 0, signal: 9 } : undefined)),
  output: vi.fn(async () => 'un\r\ndeux\r\n'),
}
const sessionByHook = vi.fn<(hookId: string) => AgentSession | undefined>()
const liveState = vi.fn<(id: string) => AgentSession['state'] | undefined>()
const agents = { sessionByHook, liveState }
const queued: QueuedPrompt[] = []
const queue = { sendMany: vi.fn<(ids: string[], body: string) => Promise<PromptSendResult[]>>(), list: () => queued }
const browserTabs = {
  list: vi.fn(() => [{ tabId: 'b1', url: 'http://localhost:3000/', title: 'Dev' }]),
  tab: vi.fn(() => undefined),
  create: vi.fn(),
}
const browser = { tabs: browserTabs, captureDir: '/captures' }
const runs = { show: vi.fn(), ask: vi.fn(), reply: vi.fn() }
const gates = { open: vi.fn() }
const handle = () => cliHandlers(db, { terminals, agents, queue, browser, runs, gates })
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
  liveState.mockReset()
  queue.sendMany.mockReset()
  queued.length = 0
  browserTabs.list.mockClear()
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
  await expect(handle()({ command: 'tasks.list', projectId: 'inconnu' })).rejects.toThrow(CliNotFoundError)
  await expect(handle()({ command: 'worktrees.list', projectId: 'inconnu' })).rejects.toThrow(CliNotFoundError)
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
  await expect(handle()({ command: 'context', sessionId: 'hook' })).rejects.toThrow(CliNotFoundError)
  sessionByHook.mockReturnValue(session(dir))
  await expect(handle()({ command: 'context', sessionId: 'hook' })).resolves.toMatchObject({ project: null, task: null })
})

it('pilote le navigateur dans le projet de la session de l’agent seulement', async () => {
  const project = await addProject(db, repo)
  sessionByHook.mockReturnValue(session(repo))
  await expect(handle()({ command: 'browser.tabs', sessionId: 'hook' })).resolves.toEqual(browserTabs.list())
  expect(browserTabs.list).toHaveBeenCalledWith(project.id)
  await expect(handle()({ command: 'browser.text', sessionId: 'hook', tabId: 'b1' })).rejects.toThrow(CliNotFoundError)
  expect(browserTabs.tab).toHaveBeenCalledWith({ tabId: 'b1', projectId: project.id })
})

it('refuse le navigateur à une session inconnue ou hors projet', async () => {
  await expect(handle()({ command: 'browser.tabs', sessionId: 'hook' })).rejects.toThrow(CliNotFoundError)
  sessionByHook.mockReturnValue(session(dir))
  await expect(handle()({ command: 'browser.tabs', sessionId: 'hook' })).rejects.toThrow(CliNotFoundError)
  expect(browserTabs.list).not.toHaveBeenCalled()
})

// Envoie une ligne brute au socket et rend la réponse JSON du serveur.
function exchange(path: string, line: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const client = createConnection(path, () => client.write(line + '\n'))
    let body = ''
    client.on('data', (chunk) => (body += chunk))
    client.once('end', () => resolve(JSON.parse(body)))
    client.once('error', reject)
  })
}

it.each([
  ['pas du JSON'],
  [JSON.stringify({ command: 'projects.remove' })],
  [JSON.stringify({ command: 'projects.list', extra: 1 })],
  // Seul l'humain tranche une porte, depuis l'appli.
  [JSON.stringify({ command: 'gate.decide', sessionId: 'hook', id: 1, option: 0 })],
  [JSON.stringify({ command: 'gate.open', sessionId: 'hook', question: 'Q ?', options: ['seule'] })],
])('répond par une erreur à une requête invalide (%s)', async (line) => {
  const path = join(dir, 'cli.sock')
  const handler = vi.fn()
  const socket = await startCliSocket(path, handler, vi.fn())
  try {
    await expect(exchange(path, line)).resolves.toEqual({ ok: false, error: 'invalid_request' })
    expect(handler).not.toHaveBeenCalled()
  } finally {
    await socket.close()
  }
})

it('ne renvoie qu’un code au client et garde le détail de l’erreur pour le journal', async () => {
  const path = join(dir, 'cli.sock')
  const warn = vi.fn()
  const detail = "fatal: not a git repository: '/home/secret/projet/.git'"
  const handler = vi.fn(async (request: CliRequest) => {
    if (request.command === 'context') throw new CliNotFoundError("Session d'agent inconnue")
    if (request.command === 'browser.tabs') throw new CliForbiddenError('URL refusée')
    throw new Error(detail)
  })
  const socket = await startCliSocket(path, handler, warn)
  try {
    const failed = await exchange(path, JSON.stringify({ command: 'worktrees.list', projectId: 'p1' }))
    expect(failed).toEqual({ ok: false, error: 'internal' })
    expect(JSON.stringify(failed)).not.toContain('/home/secret')
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(detail))
    await expect(exchange(path, JSON.stringify({ command: 'context', sessionId: 'hook' }))).resolves.toEqual({
      ok: false, error: 'not_found',
    })
    await expect(exchange(path, JSON.stringify({ command: 'browser.tabs', sessionId: 'hook' }))).resolves.toEqual({
      ok: false, error: 'forbidden',
    })
  } finally {
    await socket.close()
  }
})

it('lit et attend un terminal connu, et signale un terminal inconnu', async () => {
  await expect(handle()({ command: 'terminals.read', terminalId: 't1', lines: 1 })).resolves.toEqual({ id: 't1', lines: ['deux'] })
  await expect(handle()({ command: 'terminals.wait', terminalId: 't1', until: 'exit', timeoutSeconds: 1 }))
    .resolves.toEqual({ id: 't1', reason: 'exit', exitCode: 0, signal: 9 })
  await expect(handle()({ command: 'terminals.read', terminalId: 'x', lines: 1 })).rejects.toBeInstanceOf(CliNotFoundError)
  await expect(handle()({ command: 'terminals.wait', terminalId: 'x', until: 'exit', timeoutSeconds: 1 }))
    .rejects.toBeInstanceOf(CliNotFoundError)
})

it('abandonne l’attente quand le client se déconnecte', async () => {
  const path = join(dir, 'wait.sock')
  const settled = vi.fn()
  const warn = vi.fn()
  const cli = cliHandlers(db, { terminals: { ...terminals, activity: () => ({ lastOutputAt: 0 }) }, agents, queue, browser, runs, gates })
  const waiting = vi.fn<typeof cli>((request, signal) => cli(request, signal).finally(settled))
  const socket = await startCliSocket(path, waiting, warn)
  try {
    const client = createConnection(path)
    client.write(JSON.stringify({ command: 'terminals.wait', terminalId: 't1', until: 'exit', timeoutSeconds: 600 }) + '\n')
    await vi.waitFor(() => expect(waiting).toHaveBeenCalled())
    expect(settled).not.toHaveBeenCalled()
    client.destroy()
    await vi.waitFor(() => expect(settled).toHaveBeenCalled())
    expect(warn).not.toHaveBeenCalled()
  } finally {
    await socket.close()
  }
})

const send = (timeoutSeconds?: number, signal?: AbortSignal) =>
  handle()({ command: 'sessions.send', sessionId: 's1', message: 'suite', ...(timeoutSeconds && { timeoutSeconds }) }, signal)
const sent = (status: PromptSendResult['status']) => queue.sendMany.mockResolvedValue([{ sessionId: 's1', status }])

it('retrouve les worktrees liés à une URL de PR, et refuse une URL hors GitHub', async () => {
  const { id: projectId } = await addProject(db, repo)
  const url = 'https://github.com/o/r/pull/12'
  await addLink(db, { projectId, path: repo, url })
  await expect(handle()({ command: 'worktrees.find', url: `${url}/files` }))
    .resolves.toEqual([{ projectId, path: repo, branch: 'main', main: true, url }])
  await expect(handle()({ command: 'worktrees.find', url: 'https://github.com/o/r/pull/13' })).resolves.toEqual([])
  await expect(handle()({ command: 'worktrees.find', url: 'https://example.com/o/r/pull/12' }))
    .rejects.toThrow(CliInvalidRequestError)
})

it('refuse une URL plus longue que la limite des liens', async () => {
  const url = `https://github.com/o/r/pull/12/${'a'.repeat(MAX_LINK_URL_LENGTH)}`
  await expect(handle()({ command: 'worktrees.find', url })).rejects.toThrow(CliInvalidRequestError)
})

it('retrouve tous les worktrees liés à la même URL', async () => {
  const { id: projectId } = await addProject(db, repo)
  const second = join(dir, 'essai')
  execFileSync('git', ['worktree', 'add', '-q', '-b', 'essai', second], { cwd: repo })
  const url = 'https://github.com/o/r/issues/3'
  for (const path of [repo, second]) await addLink(db, { projectId, path, url })
  await expect(handle()({ command: 'worktrees.find', url })).resolves.toEqual([
    expect.objectContaining({ path: repo, url }),
    expect.objectContaining({ path: second, url }),
  ])
})

it('exclut un worktree lié déplacé, encore listé prunable par Git, et garde le lien enregistré', async () => {
  const { id: projectId } = await addProject(db, repo)
  const moved = join(dir, 'deplace')
  execFileSync('git', ['worktree', 'add', '-q', '-b', 'deplace', moved], { cwd: repo })
  const url = 'https://github.com/o/r/issues/4'
  for (const path of [repo, moved]) await addLink(db, { projectId, path, url })
  renameSync(moved, join(dir, 'ailleurs'))
  await expect(handle()({ command: 'worktrees.find', url })).resolves.toEqual([expect.objectContaining({ path: repo, url })])
  expect(linkedPaths(db, url).has(moved)).toBe(true)
})

it('liste les seules sessions d’agent ouvertes', async () => {
  const insert = db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'codex', '/wt', 'done', 1, 1)")
  insert.run('s1')
  insert.run('fermee')
  liveState.mockImplementation((id) => (id === 's1' ? 'done' : undefined))
  await expect(handle()({ command: 'sessions.list' })).resolves.toEqual([{ id: 's1', agent: 'codex', cwd: '/wt', state: 'done' }])
})

it('envoie le message par la file de prompts, sans attendre par défaut', async () => {
  liveState.mockReturnValue('done')
  sent('sent')
  await expect(send()).resolves.toEqual({ id: 's1', status: 'sent' })
  expect(queue.sendMany).toHaveBeenCalledExactlyOnceWith(['s1'], 'suite')
})

it('refuse d’envoyer à une session inconnue ou fermée, et signale un refus de la file', async () => {
  await expect(send()).rejects.toThrow(CliNotFoundError)
  expect(queue.sendMany).not.toHaveBeenCalled()
  liveState.mockReturnValue('error')
  sent('refused')
  await expect(send(5)).resolves.toEqual({ id: 's1', status: 'refused', state: 'error' })
})

it('attend la fin du tour du message envoyé', async () => {
  liveState.mockReturnValue('working')
  sent('sent')
  const waiting = send(5)
  setTimeout(() => liveState.mockReturnValue('done'), 150)
  await expect(waiting).resolves.toEqual({ id: 's1', status: 'sent', state: 'done' })
})

it('ne prend pas la fin du tour précédent pour celle d’un message encore en file', async () => {
  liveState.mockReturnValue('working')
  queued.push({ id: 4, sessionId: 's1', body: 'suite' })
  sent('queued')
  const waiting = send(5)
  setTimeout(() => liveState.mockReturnValue('done'), 100)
  setTimeout(() => { queued.length = 0; liveState.mockReturnValue('working') }, 300)
  setTimeout(() => liveState.mockReturnValue('done'), 500)
  await expect(waiting).resolves.toEqual({ id: 's1', status: 'sent', state: 'done' })
  expect(queued).toEqual([])
})

it.each(['waiting', 'error', undefined] as const)('rend la main quand l’agent passe à %s', async (state) => {
  liveState.mockReturnValueOnce('working').mockReturnValue(state)
  queued.push({ id: 4, sessionId: 's1', body: 'suite' })
  sent('queued')
  await expect(send(5)).resolves.toEqual({ id: 's1', status: 'queued', state: state ?? 'closed' })
})

it('abandonne au délai maximum, et à la déconnexion du client', async () => {
  liveState.mockReturnValue('working')
  sent('sent')
  await expect(send(1)).resolves.toEqual({ id: 's1', status: 'sent', state: 'working', reason: 'timeout' })
  const gone = new AbortController()
  const waiting = send(600, gone.signal)
  setTimeout(() => gone.abort(), 50)
  await expect(waiting).rejects.toThrow()
})

it('refuse qu’un agent s’envoie un message : son tour attendrait la commande', async () => {
  liveState.mockReturnValue('working')
  sessionByHook.mockReturnValue(session('/wt'))
  const own = handle()({ command: 'sessions.send', sessionId: 's1', message: 'x', callerSessionId: 'hook', timeoutSeconds: 5 })
  await expect(own).rejects.toThrow(CliInvalidRequestError)
  expect(sessionByHook).toHaveBeenCalledWith('hook')
  expect(queue.sendMany).not.toHaveBeenCalled()

  const path = join(dir, 'self.sock')
  const socket = await startCliSocket(path, handle(), vi.fn())
  try {
    const request = { command: 'sessions.send', sessionId: 's1', message: 'x', callerSessionId: 'hook' }
    await expect(exchange(path, JSON.stringify(request))).resolves.toEqual({
      ok: false, error: 'invalid_request', message: expect.stringContaining('lui-même'),
    })
  } finally {
    await socket.close()
  }
})

it('livre au terminal de l’agent un message débarrassé de ses caractères de contrôle', async () => {
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('s1', 'codex', '/wt', 'done', 1, 1)").run()
  liveState.mockReturnValue('done')
  const writePrompt = vi.fn(async () => {})
  const real = createAgentQueue(db, { liveState, writePrompt, promptable: () => true }, vi.fn())
  const message = 'a\x1b[201~\rb\x1b[200~\x1b[31m\x03\x7f\u009bc\n\td'
  await expect(cliHandlers(db, { terminals, agents, queue: real, browser, runs, gates })({ command: 'sessions.send', sessionId: 's1', message }))
    .resolves.toEqual({ id: 's1', status: 'sent' })
  expect(writePrompt).toHaveBeenCalledExactlyOnceWith('s1', '\x1b[200~a[201~b[200~[31mc\n\td\x1b[201~\r')
})

it('passe les commandes de run au module runs avec la session de l’agent', async () => {
  sessionByHook.mockReturnValue(session('/wt'))
  runs.show.mockReturnValue({ id: 1 })
  runs.ask.mockResolvedValue({ id: 3, status: 'answered', answer: 'R' })
  runs.reply.mockReturnValue({ id: 3, status: 'answered' })
  const gone = new AbortController()
  await expect(handle()({ command: 'runs.show', sessionId: 'hook' })).resolves.toEqual({ id: 1 })
  expect(runs.show).toHaveBeenCalledWith('s1')
  await expect(handle()({ command: 'runs.ask', sessionId: 'hook', to: 'human', question: 'Q', timeoutSeconds: 5 }, gone.signal))
    .resolves.toEqual({ id: 3, status: 'answered', answer: 'R' })
  expect(runs.ask).toHaveBeenCalledWith('s1', { to: 'human', question: 'Q', timeoutSeconds: 5 }, gone.signal)
  await handle()({ command: 'runs.reply', sessionId: 'hook', messageId: 3, answer: 'R' })
  expect(runs.reply).toHaveBeenCalledWith('s1', { messageId: 3, answer: 'R' })
  sessionByHook.mockReturnValue(undefined)
  await expect(handle()({ command: 'runs.show', sessionId: 'hook' })).rejects.toThrow(CliNotFoundError)
})

it('ouvre une porte pour la session de l’agent', async () => {
  sessionByHook.mockReturnValue(session('/wt'))
  gates.open.mockReturnValue({ id: 1, status: 'open' })
  await expect(handle()({ command: 'gate.open', sessionId: 'hook', question: 'Q ?', options: ['A', 'B'] }))
    .resolves.toEqual({ id: 1, status: 'open' })
  expect(gates.open).toHaveBeenCalledWith('s1', { question: 'Q ?', options: ['A', 'B'] })
})

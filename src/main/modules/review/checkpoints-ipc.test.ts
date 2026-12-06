import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { IpcChannel, IpcRequest, IpcResponse } from '../../../shared/ipc'
import { addProject } from '../projects/registry'
import { isRestoring } from '../projects/worktree-busy'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import { checkpointAfterTurn, registerCheckpointHandlers } from './checkpoints-ipc'
import { listCheckpoints } from './checkpoints'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))
vi.mock('../shell/window', () => ({ rendererUrl: () => 'file:///workflow-ultimate/index.html' }))

let dir: string
let repo: string
let db: DatabaseSync
let projectId: string
const sessionId = randomUUID()
const hasActiveTurn = vi.fn<(worktree: string) => boolean>()
const afterRestore = vi.fn()
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString()

function invoke(channel: IpcChannel, request: unknown): Promise<unknown> {
  const handler = vi.mocked(ipcMain.handle).mock.calls.findLast(([name]) => name === channel)?.[1]
  if (!handler) throw new Error(`Handler absent : ${channel}`)
  const event = {
    senderFrame: { url: 'file:///workflow-ultimate/index.html', parent: null },
  } as unknown as IpcMainInvokeEvent
  return handler(event, request)
}
const setState = (state: string) => db.prepare('UPDATE agent_sessions SET state = ? WHERE id = ?').run(state, sessionId)
const prepareRestore = (target: IpcRequest<'checkpoints:prepareRestore'>) =>
  invoke('checkpoints:prepareRestore', target) as Promise<IpcResponse<'checkpoints:prepareRestore'>>

beforeEach(async () => {
  vi.mocked(ipcMain.handle).mockClear()
  afterRestore.mockReset()
  hasActiveTurn.mockReset().mockReturnValue(false)
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-checkpoints-ipc-')))
  repo = join(dir, 'projet')
  mkdirSync(repo)
  git('init', '-q')
  git('config', 'user.name', 't')
  git('config', 'user.email', 't@t')
  writeFileSync(join(repo, 'a.txt'), 'v1\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  projectId = (await addProject(db, repo)).id
  db.prepare(
    `INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'claude-code', ?, 'done', 1, 1)`,
  ).run(sessionId, repo)
  registerCheckpointHandlers(db, hasActiveTurn, afterRestore)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

it('enregistre un point à la fin du tour de la session, dans son worktree', async () => {
  writeFileSync(join(repo, 'a.txt'), 'v2\n')
  await checkpointAfterTurn(db, sessionId)
  expect(await listCheckpoints(repo, sessionId)).toHaveLength(1)
})

it('ignore sans lever d’erreur une session inconnue ou un dossier qui n’est plus un dépôt', async () => {
  await expect(checkpointAfterTurn(db, randomUUID())).resolves.toBeUndefined()
  db.prepare('UPDATE agent_sessions SET cwd = ? WHERE id = ?').run(join(dir, 'absent'), sessionId)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  await expect(checkpointAfterTurn(db, sessionId)).resolves.toBeUndefined()
  expect(warn).toHaveBeenCalled()
  warn.mockRestore()
})

it('liste les points avec l’alerte de changements non sauvés, puis restaure après confirmation', async () => {
  const target = { projectId, worktreePath: repo, sessionId }
  writeFileSync(join(repo, 'a.txt'), 'v2\n')
  await checkpointAfterTurn(db, sessionId)
  writeFileSync(join(repo, 'a.txt'), 'v3\n')

  const listed = (await invoke('checkpoints:list', target)) as { points: { id: string }[]; unsaved: boolean }
  expect(listed.unsaved).toBe(true)
  const id = listed.points[0]!.id
  const diff = (await invoke('checkpoints:diff', { ...target, id })) as { patch: string }
  expect(diff.patch).toContain('+v2')

  const { expectedTree } = await prepareRestore({ ...target, id })
  const restore = { ...target, id, confirmed: true, expectedTree }
  await expect(invoke('checkpoints:restore', { ...restore, discardUnsaved: false })).rejects.toThrow(
    'changements non sauvés',
  )
  await expect(invoke('checkpoints:restore', { ...restore, confirmed: false, discardUnsaved: true })).rejects.toThrow(
    /Requête IPC invalide/,
  )
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('v3\n')
  afterRestore.mockClear()
  afterRestore.mockImplementation(() => expect(isRestoring(repo)).toBe(false))
  await invoke('checkpoints:restore', { ...restore, discardUnsaved: true })
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('v2\n')
  expect(afterRestore).toHaveBeenCalledOnce()
})

it.each(['starting', 'working', 'waiting'])('refuse de restaurer pendant que l’agent est en cours de tour (%s)', async (state) => {
  writeFileSync(join(repo, 'a.txt'), 'v2\n')
  await checkpointAfterTurn(db, sessionId)
  const id = (await listCheckpoints(repo, sessionId))[0]!.id
  const target = { projectId, worktreePath: repo, sessionId, id }
  const { expectedTree } = await prepareRestore(target)
  setState(state)
  hasActiveTurn.mockReturnValueOnce(true)
  await expect(
    invoke('checkpoints:restore', {
      ...target, confirmed: true, discardUnsaved: true, expectedTree,
    }),
  ).rejects.toThrow('en cours de tour')
  expect(hasActiveTurn).toHaveBeenCalledExactlyOnceWith(repo)
})

it('ignore une ligne de session restée en cours de tour alors que son terminal est fermé', async () => {
  writeFileSync(join(repo, 'a.txt'), 'v2\n')
  await checkpointAfterTurn(db, sessionId)
  const id = (await listCheckpoints(repo, sessionId))[0]!.id
  setState('working')
  writeFileSync(join(repo, 'a.txt'), 'v3\n')
  const target = { projectId, worktreePath: repo, sessionId, id }
  const { expectedTree } = await prepareRestore(target)
  await invoke('checkpoints:restore', {
    ...target, confirmed: true, discardUnsaved: true, expectedTree,
  })
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('v2\n')
})

it('refuse un worktree qui n’appartient pas au projet', async () => {
  await expect(
    invoke('checkpoints:list', { projectId, worktreePath: join(dir, 'autre'), sessionId }),
  ).rejects.toThrow(/n'est pas un worktree de ce projet/)
})

it('demande une nouvelle confirmation si le worktree change après l’alerte', async () => {
  writeFileSync(join(repo, 'a.txt'), 'v2\n')
  await checkpointAfterTurn(db, sessionId)
  const id = (await listCheckpoints(repo, sessionId))[0]!.id
  const target = { projectId, worktreePath: repo, sessionId, id }
  writeFileSync(join(repo, 'a.txt'), 'v3\n')
  const prepared = await prepareRestore(target)
  expect(prepared.unsaved).toBe(true)

  writeFileSync(join(repo, 'a.txt'), 'v4\n')
  const restore = { ...target, confirmed: true, discardUnsaved: true }
  await expect(invoke('checkpoints:restore', { ...restore, expectedTree: prepared.expectedTree }))
    .rejects.toThrow('Confirmez à nouveau')
  await expect(invoke('checkpoints:restore', restore)).rejects.toThrow('Confirmez à nouveau')
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('v4\n')

  const latest = await prepareRestore(target)
  await invoke('checkpoints:restore', { ...restore, expectedTree: latest.expectedTree })
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('v2\n')
})

it.each(['checkpoints:list', 'checkpoints:diff', 'checkpoints:prepareRestore', 'checkpoints:restore'] as const)(
  'refuse %s pour le point d’une session liée à un autre worktree',
  async (channel) => {
    const other = join(dir, 'autre')
    git('worktree', 'add', '-qb', 'autre', other)
    writeFileSync(join(repo, 'a.txt'), 'v2\n')
    await checkpointAfterTurn(db, sessionId)
    const id = (await listCheckpoints(repo, sessionId))[0]!.id
    const target = { projectId, worktreePath: other, sessionId }
    const request = channel === 'checkpoints:list' ? target : channel === 'checkpoints:restore'
      ? { ...target, id, confirmed: true, discardUnsaved: true }
      : { ...target, id }

    await expect(invoke(channel, request)).rejects.toThrow('La session n’appartient pas à ce worktree')
    expect(readFileSync(join(other, 'a.txt'), 'utf8')).toBe('v1\n')
    expect(afterRestore).not.toHaveBeenCalled()
  },
)

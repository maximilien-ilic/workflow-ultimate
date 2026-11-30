import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi } from 'vitest'
import type { IpcResponse } from '../../../shared/ipc'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import { gitStatus, parseGitStatus } from './git-status'
import { registerProjectHandlers } from './ipc'
import { listWorktrees } from './worktrees'

type Snapshot = IpcResponse<'worktrees:snapshot'>
const handlers = vi.hoisted(() => new Map<string, (request: { projectId: string }) => Promise<Snapshot>>())
vi.mock('electron', () => ({}))
vi.mock('../shell/ipc', () => ({ handle: (channel: string, handler: never) => handlers.set(channel, handler) }))
vi.mock('./orca-import-ipc', () => ({ registerOrcaImport: vi.fn() }))
vi.mock('./git-status', async (original) => ({
  ...await original<typeof import('./git-status')>(),
  gitStatus: vi.fn(),
}))
vi.mock('./worktrees', () => ({ listWorktrees: vi.fn() }))

it('borne les états Git en vol et conserve l’ordre et les états indisponibles', async () => {
  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  const projectId = 'projet'
  db.prepare('INSERT INTO projects (id, path, git_dir, name, added_at) VALUES (?, ?, ?, ?, ?)').run(
    projectId, '/repo', '/repo/.git', 'repo', 0,
  )
  const worktrees = Array.from({ length: 24 }, (_, index) => ({
    path: '/repo/' + index, branch: 'main', main: index === 0,
  }))
  vi.mocked(listWorktrees).mockResolvedValue(worktrees)
  const unavailable = worktrees[0]!.path
  const status = parseGitStatus('# branch.head main\0')
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  let active = 0
  let peakActive = 0
  vi.mocked(gitStatus).mockImplementation(async (path) => {
    active++
    peakActive = Math.max(active, peakActive)
    await gate
    active--
    if (path === unavailable) throw new Error('Worktree indisponible')
    return status
  })

  registerProjectHandlers(db)
  const snapshot = handlers.get('worktrees:snapshot')!({ projectId })
  await Promise.resolve()
  release()

  expect(await snapshot).toEqual(worktrees.map((worktree) => ({
    ...worktree, status: worktree.path === unavailable ? null : status,
  })))
  expect(peakActive).toBeGreaterThan(1)
  expect(peakActive).toBeLessThan(worktrees.length)
})

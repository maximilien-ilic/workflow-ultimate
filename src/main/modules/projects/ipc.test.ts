import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import type { IpcResponse } from '../../../shared/ipc'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import { gitStatus, parseGitStatus } from './git-status'
import { registerProjectHandlers, registerWorktreeRemoval } from './ipc'
import { listWorktrees, removeWorktree } from './worktrees'
import { whileRestoring } from './worktree-busy'

type Snapshot = IpcResponse<'worktrees:snapshot'>
const handlers = vi.hoisted(() => new Map<string, (request: { projectId: string }) => Promise<Snapshot>>())
vi.mock('electron', () => ({}))
vi.mock('../shell/ipc', () => ({ handle: (channel: string, handler: never) => handlers.set(channel, handler) }))
vi.mock('./orca-import-ipc', () => ({ registerOrcaImport: vi.fn() }))
vi.mock('./git-status', async (original) => ({
  ...await original<typeof import('./git-status')>(),
  gitStatus: vi.fn(),
}))
vi.mock('./worktrees', () => ({ listWorktrees: vi.fn(), removeWorktree: vi.fn(), DirtyWorktreeError: class extends Error {} }))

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

describe('worktrees:remove', () => {
  const idle = { hasActiveTurn: () => false, hasOpenTerminal: () => false }

  function register(activity: typeof idle) {
    const db = new DatabaseSync(':memory:')
    migrate(db, migrations)
    db.prepare('INSERT INTO projects (id, path, git_dir, name, added_at) VALUES (?, ?, ?, ?, ?)').run(
      'projet', '/repo', '/repo/.git', 'repo', 0,
    )
    registerWorktreeRemoval(db, activity)
    vi.mocked(removeWorktree).mockReset().mockResolvedValue(undefined)
    return handlers.get('worktrees:remove') as unknown as (request: object) => Promise<unknown>
  }
  const request = { projectId: 'projet', path: '/wt/tache', force: true }

  it('supprime un worktree sans activité comme avant', async () => {
    await expect(register(idle)(request)).resolves.toEqual({ removed: true, dirtyFiles: 0 })
    expect(removeWorktree).toHaveBeenCalledWith('/repo', '/wt/tache', { force: true })
  })

  it('refuse sans rien supprimer quand un agent ou un terminal vise ce worktree', async () => {
    for (const activity of [{ ...idle, hasActiveTurn: () => true }, { ...idle, hasOpenTerminal: () => true }]) {
      await expect(register(activity)(request)).rejects.toThrow(/ce worktree/)
      expect(removeWorktree).not.toHaveBeenCalled()
    }
  })

  it('refuse sans rien supprimer pendant une restauration', async () => {
    const remove = register(idle)
    await whileRestoring('/wt/tache', () => expect(remove(request)).rejects.toThrow('restauré'))
    expect(removeWorktree).not.toHaveBeenCalled()
  })
})

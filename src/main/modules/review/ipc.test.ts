import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { expect, it, vi } from 'vitest'
import type { IpcChannel } from '../../../shared/ipc'
import { addProject } from '../projects/registry'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import { registerReviewHandlers } from './ipc'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))
vi.mock('../shell/window', () => ({ rendererUrl: () => 'file:///workflow-ultimate/index.html' }))

function invoke(channel: IpcChannel, request: unknown): Promise<unknown> {
  const handler = vi.mocked(ipcMain.handle).mock.calls.find(([name]) => name === channel)?.[1]
  if (!handler) throw new Error(`Handler absent : ${channel}`)
  const event = {
    senderFrame: { url: 'file:///workflow-ultimate/index.html', parent: null },
  } as unknown as IpcMainInvokeEvent
  return handler(event, request)
}

it('limite la lecture et la sauvegarde de commentaires aux worktrees du projet', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'wu-review-ipc-'))
  try {
    const repo = join(realpathSync(directory), 'projet')
    const other = join(realpathSync(directory), 'autre')
    for (const path of [repo, other]) execFileSync('git', ['init', '-q', path])

    using db = new DatabaseSync(':memory:')
    migrate(db, migrations)
    const project = await addProject(db, repo)
    const otherProject = await addProject(db, other)
    registerReviewHandlers(db, {
      activeCount: vi.fn(),
      isOpen: vi.fn(),
      onSlotAvailable: vi.fn(),
      onSocketEvent: vi.fn(),
      sessionAgent: vi.fn(),
      start: vi.fn(),
      writeReview: vi.fn(),
      writePrompt: vi.fn(),
      liveState: vi.fn(),
      promptable: vi.fn(),
    }, () => false)

    const draft = { path: 'src/fichier.ts', side: 'after', line: 1, body: 'À vérifier' }
    const target = { projectId: otherProject.id, worktreePath: other }
    await invoke('review:addComment', { ...target, ...draft })
    const wrongProject = { ...target, projectId: project.id }
    await expect(invoke('review:worktreePrState', wrongProject)).rejects.toThrow(/n'est pas un worktree de ce projet/)
    await expect(invoke('review:worktreePrState', { ...target, extra: true })).rejects.toThrow(/Requête IPC invalide/)
    await expect(invoke('review:worktreePrState', target)).resolves.toBe('none')
    await expect(invoke('fixError:ci', wrongProject)).rejects.toThrow(/n'est pas un worktree de ce projet/)
    await expect(invoke('fixError:ci', target)).rejects.toThrow(/Aucune pull request/)
    await expect(invoke('review:comments', wrongProject)).rejects.toThrow(/n'est pas un worktree de ce projet/)
    await expect(invoke('review:addComment', { ...wrongProject, ...draft }))
      .rejects.toThrow(/n'est pas un worktree de ce projet/)
    await expect(invoke('review:comments', target)).resolves.toEqual([
      { ...draft, id: expect.any(Number), sentAt: null },
    ])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

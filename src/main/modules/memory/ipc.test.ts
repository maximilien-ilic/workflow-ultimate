import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi } from 'vitest'
import type { MemoryView } from '../../../shared/memory'

const projectId = '123e4567-e89b-42d3-a456-426614174000'
const handlers = new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>()
const openExternal = vi.fn()
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: never) => handlers.set(channel, handler) },
  app: { isPackaged: true },
  shell: { openExternal: (url: string) => openExternal(url) },
}))
vi.mock('../projects/registry', () => ({
  getProject: () => ({ id: projectId, name: 'Projet' }),
}))

const { registerMemory } = await import('./ipc')
const { rendererUrl } = await import('../shell/window')

it('encode les espaces du coffre et de la note en %20 dans le lien Obsidian', async () => {
  const root = mkdtempSync(join(tmpdir(), 'memory-ipc-'))
  vi.stubEnv('XDG_CONFIG_HOME', root)
  try {
    using db = new DatabaseSync(':memory:')
    registerMemory(db)
    const event = { sender: {}, senderFrame: { url: rendererUrl(), parent: null } }
    const vault = join(root, 'Mon coffre')
    await handlers.get('memory:configure')!(event, { enabled: true, vault, budget: 1200 })
    const { directory } = (await handlers.get('memory:view')!(event, { projectId })) as MemoryView
    const id = 'Ma note.md'
    writeFileSync(join(directory, id), '# Ma note')
    await handlers.get('memory:open')!(event, { projectId, id })

    expect(openExternal).toHaveBeenCalledWith(
      `obsidian://open?path=${encodeURIComponent(root)}%2FMon%20coffre%2FProjets%2FProjet-${projectId}%2FMa%20note.md`,
    )
  } finally {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  }
})

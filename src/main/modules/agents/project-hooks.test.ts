import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { once: vi.fn() }, ipcMain: { handle: vi.fn() }, BrowserWindow: class {} }))
const { projectHooks } = await import('./project-hooks')
const { addProject } = await import('../projects/registry')
const { openDatabase } = await import('../shell/db')
const { migrations } = await import('../shell/migrations')
const { writeAtomicJson } = await import('../shell/settings')

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wu-project-hooks-'))
  vi.stubEnv('XDG_CONFIG_HOME', join(dir, 'config'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

it('applique les hooks désactivés du projet qui contient le dossier, et aucun ailleurs', async () => {
  const repo = join(dir, 'repo')
  execFileSync('git', ['init', '-q', repo])
  const db = openDatabase(join(dir, 'app.db'), migrations)
  const { id } = await addProject(db, repo)
  const disabled = projectHooks(db)
  await expect(disabled(repo)).resolves.toEqual([])
  writeAtomicJson(join(dir, 'config', 'workflow-ultimate', 'settings.json'), { disabledHooks: { [id]: ['Stop'] } })
  await expect(disabled(repo)).resolves.toEqual(['Stop'])
  await expect(disabled(dir)).resolves.toEqual([])
})

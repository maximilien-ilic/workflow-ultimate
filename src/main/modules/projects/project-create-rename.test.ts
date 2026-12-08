import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDatabase } from '../shell/db'
import { migrations } from '../shell/migrations'

const renameFailure = vi.hoisted(() => ({ run: undefined as undefined | (() => void) }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    rename: async (from: string, to: string) => {
      renameFailure.run?.()
      throw Object.assign(new Error('EXDEV: rename refusé'), { code: 'EXDEV', from, to })
    },
  }
})
const { createProject } = await import('./project-create')

let dir: string
let db: DatabaseSync
const request = () => ({ parent: dir, name: 'app', template: false, allowNested: false })

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-create-rename-')))
  db = openDatabase(join(dir, 'app.db'), migrations)
})
afterEach(() => {
  renameFailure.run = undefined
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

it('libère la destination vide quand le renommage final échoue, en gardant la cause', async () => {
  await expect(createProject(db, request())).rejects.toThrow(/EXDEV: rename refusé/)
  expect(existsSync(join(dir, 'app'))).toBe(false)
  expect(readdirSync(dir).filter((name) => name !== 'app.db' && !name.startsWith('app.db-'))).toEqual([])
})

it('garde une destination remplie entre-temps et le dit dans le message', async () => {
  renameFailure.run = () => writeFileSync(join(dir, 'app', 'notes.txt'), 'à garder')
  await expect(createProject(db, request())).rejects.toThrow(/laissé en place/)
  expect(existsSync(join(dir, 'app', 'notes.txt'))).toBe(true)
})

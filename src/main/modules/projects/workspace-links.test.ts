import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import { addProject, removeProject } from './registry'
import { addLink, forgetLinks, linkedPaths, listLinks, removeLink } from './workspace-links'

const PR = 'https://github.com/o/r/pull/12'
let dir: string
let repo: string
let db: DatabaseSync
let projectId: string

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-links-')))
  repo = join(dir, 'app')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
  db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db, migrations)
  projectId = (await addProject(db, repo)).id
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const link = (url: string, path = repo) => addLink(db, { projectId, path, url })

it('lie une URL canonique à un worktree, une seule fois', async () => {
  await expect(link(`${PR}/files`)).resolves.toBe(PR)
  await link('https://github.com/O/R/pull/12')
  expect(listLinks(db)).toEqual([{ projectId, worktreePath: repo, url: PR }])
  expect(linkedPaths(db, 'https://github.com/O/r/pull/12')).toEqual(new Set([repo]))
})

it('refuse une URL hors GitHub ou un dossier qui n’est pas un worktree du projet', async () => {
  await expect(link('https://example.com/o/r/pull/1')).rejects.toThrow('github.com')
  await expect(link(PR, dir)).rejects.toThrow('worktree')
  expect(listLinks(db)).toEqual([])
})

it('retire un lien, oublie ceux d’un worktree supprimé et suit le retrait du projet', async () => {
  const issue = 'https://github.com/o/r/issues/3'
  await link(PR)
  await link(issue)
  removeLink(db, { projectId, path: repo, url: PR })
  expect(listLinks(db).map(({ url }) => url)).toEqual([issue])
  forgetLinks(db, [repo])
  expect(listLinks(db)).toEqual([])
  await link(PR)
  removeProject(db, projectId)
  expect(listLinks(db)).toEqual([])
})

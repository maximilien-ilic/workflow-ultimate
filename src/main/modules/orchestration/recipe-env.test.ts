import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { addProject } from '../projects/registry'
import { openDatabase } from '../shell/db'
import { migrations } from '../shell/migrations'
import { checkWorktree, openPullRequest } from './recipe-env'

let dir: string
let repo: string
let worktree: string
let db: DatabaseSync
let projectId: string
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'pipe' })
const run = (overrides: { worktreePath?: string | null } = {}) => ({ projectId, worktreePath: worktree, branch: 'feat/1-x', ...overrides })

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-recipe-env-')))
  repo = join(dir, 'projet')
  worktree = join(dir, 'worktree')
  git(dir, 'init', '-qb', 'main', repo)
  git(repo, 'commit', '--allow-empty', '-qm', 'base')
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/1-x', worktree)
  db = openDatabase(join(dir, 'app.db'), migrations)
  projectId = (await addProject(db, repo)).id
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

it('accepte le worktree lié du projet sur la branche attendue', async () => {
  await expect(checkWorktree(db, run())).resolves.toBeUndefined()
})

it.each([
  ['une branche différente', () => git(worktree, 'checkout', '-qb', 'autre'), () => run()],
  ['un worktree supprimé', () => git(repo, 'worktree', 'remove', '--force', worktree), () => run()],
  ['le dépôt principal', () => {}, () => run({ worktreePath: repo })],
  ['un chemin non mémorisé', () => {}, () => run({ worktreePath: null })],
])('refuse %s', async (_label, change, request) => {
  change()
  await expect(checkWorktree(db, request())).rejects.toThrow(/worktree/i)
})

it('refuse un worktree d’un autre dépôt', async () => {
  const other = join(dir, 'autre')
  git(dir, 'init', '-qb', 'feat/1-x', other)
  await expect(checkWorktree(db, run({ worktreePath: other }))).rejects.toThrow(/worktree/i)
})

it('refuse une entrée périmée : le worktree a disparu hors de Git et un autre dépôt occupe son chemin', async () => {
  rmSync(worktree, { recursive: true, force: true })
  git(dir, 'init', '-qb', 'feat/1-x', worktree)
  git(worktree, 'commit', '--allow-empty', '-qm', 'autre dépôt')
  expect(git(repo, 'worktree', 'list').toString()).toContain(worktree) // Git le croit encore là
  await expect(checkWorktree(db, run())).rejects.toThrow(/worktree/i)
})

it('refuse un sous-dossier du worktree', async () => {
  const sub = join(worktree, 'sous')
  mkdirSync(sub)
  await expect(checkWorktree(db, run({ worktreePath: sub }))).rejects.toThrow(/worktree/i)
})

it('ne pousse rien depuis un dossier qui n’est plus le worktree de la recette', async () => {
  git(worktree, 'checkout', '-qb', 'autre')
  await expect(openPullRequest(db, run())).rejects.toThrow(/worktree/i)
})

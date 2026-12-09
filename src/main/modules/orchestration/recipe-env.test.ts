import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addProject } from '../projects/registry'
import * as reviewCommit from '../review/commit'
import { openDatabase } from '../shell/db'
import { migrations } from '../shell/migrations'
import { checkWorktree, openPullRequest, revision, runTests } from './recipe-env'

let dir: string
let repo: string
let worktree: string
let db: DatabaseSync
let projectId: string
let testedRevision: string
const signal = new AbortController().signal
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
  testedRevision = git(worktree, 'rev-parse', 'HEAD').toString().trim()
  db = openDatabase(join(dir, 'app.db'), migrations)
  projectId = (await addProject(db, repo)).id
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

it('revision change avec chaque commit du worktree', async () => {
  const before = await revision(worktree)
  git(worktree, 'commit', '--allow-empty', '-qm', 'autre')
  expect(await revision(worktree)).not.toBe(before)
})

it('ne valide pas HEAD quand le worktree contient des changements non commités', async () => {
  writeFileSync(join(worktree, 'non-suivi.txt'), 'correctif local')
  await expect(revision(worktree)).resolves.toBeNull()
  git(worktree, 'add', 'non-suivi.txt')
  await expect(revision(worktree)).resolves.toBeNull()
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
  await expect(openPullRequest(db, run(), testedRevision, signal)).rejects.toThrow(/worktree/i)
})

it('renvoie aux tests si la publication retrouve déjà un autre commit local', async () => {
  git(worktree, 'commit', '--allow-empty', '-qm', 'non testé')
  const push = vi.spyOn(reviewCommit, 'pushBranch')
  await expect(openPullRequest(db, run(), testedRevision, signal)).resolves.toBeNull()
  expect(push).not.toHaveBeenCalled()
})

it('refuse la PR de l’autre branche si le worktree change de branche pendant le push', async () => {
  git(repo, 'remote', 'add', 'origin', 'https://github.com/example/projet.git')
  vi.spyOn(reviewCommit, 'pushBranch').mockImplementation(async () => {
    git(worktree, 'checkout', '-qb', 'autre')
    return ''
  })
  writeFileSync(join(dir, 'gh'), `#!/bin/sh
case "$1 $2" in
  'repo view') echo '{"url":"https://github.com/example/projet"}' ;;
  'pr list')
    [ "$4" = '--head=autre' ] || exit 1
    echo '[{"number":9,"title":"Autre","url":"https://github.com/example/projet/pull/9","state":"OPEN","headRepository":{"nameWithOwner":"example/projet"}}]' ;;
  'pr checks') echo '[]' ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 })
  vi.stubEnv('PATH', dir + ':' + process.env.PATH)

  await expect(openPullRequest(db, run(), testedRevision, signal)).rejects.toThrow(/branche du worktree a changé/)
})

it('lance npm test sans les secrets ni les redirections Git de l’appli', async () => {
  const seen = join(dir, 'env.txt')
  writeFileSync(join(dir, 'npm'), `#!/bin/sh\nenv > '${seen}'\n`, { mode: 0o700 })
  vi.stubEnv('PATH', dir + ':' + process.env.PATH)
  vi.stubEnv('DEPLOY_SECRET', 'secret')
  vi.stubEnv('OPENAI_API_KEY', 'cle')
  vi.stubEnv('GIT_DIR', join(repo, '.git'))
  vi.stubEnv('GIT_WORK_TREE', repo)

  await expect(runTests(worktree, signal)).resolves.toEqual({ ok: true, output: '' })

  const env = readFileSync(seen, 'utf8')
  expect(env).not.toMatch(/^(DEPLOY_SECRET|OPENAI_API_KEY|GIT_DIR|GIT_WORK_TREE)=/m)
  expect(env).toMatch(/^CI=1$/m)
})

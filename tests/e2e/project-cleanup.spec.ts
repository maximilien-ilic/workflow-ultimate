import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
import { electronOptions } from './electron-profile'

const OLD_DATE = '2020-01-01T00:00:00'
let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-cleanup-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd }).toString().trim()

function commit(cwd: string, message: string, date?: string) {
  const env = date ? { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } : process.env
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', message], { cwd, env })
}

function makeRepo() {
  const repo = join(dir, 'projet')
  mkdirSync(repo)
  git(repo, 'init', '-qb', 'main')
  writeFileSync(join(repo, 'CLAUDE.md'), '@AGENTS.md\n')
  git(repo, 'add', '-A')
  commit(repo, 'Initial')
  return repo
}

function addWorktree(repo: string, branch: string, date: string) {
  const path = join(dir, branch.replace('/', '-'))
  git(repo, 'worktree', 'add', '-q', '-b', branch, path)
  commit(path, branch, date)
  return path
}

test('l’aperçu ne supprime rien, la confirmation retire les worktrees propres et le rapport liste le reste', async () => {
  const repo = makeRepo()
  const clean = addWorktree(repo, 'feat/propre', OLD_DATE)
  const dirty = addWorktree(repo, 'feat/sale', OLD_DATE)
  const recent = addWorktree(repo, 'feat/recente', new Date().toISOString())
  writeFileSync(join(dirty, 'brouillon.txt'), 'x')
  const app = await _electron.launch(electronOptions(dir))
  const page = await app.firstWindow()
  try {
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
    await page.getByRole('button', { name: /^Commandes/ }).click()
    const search = page.getByRole('combobox', { name: /commande/i })
    await search.fill('Nettoyer les workspaces')
    await search.press('Enter')

    const dialog = page.getByRole('dialog', { name: /Nettoyer les workspaces/ })
    await dialog.getByRole('checkbox', { name: /fusionnée/ }).uncheck()
    await dialog.getByRole('checkbox', { name: /Inactif depuis/ }).check()
    await dialog.getByRole('button', { name: 'Aperçu' }).click()

    const list = dialog.getByRole('list', { name: 'Worktrees à supprimer' })
    await expect(list.getByRole('listitem')).toHaveCount(2)
    await expect(list.getByRole('checkbox', { name: 'feat/propre' })).toBeChecked()
    await expect(list.getByRole('checkbox', { name: 'feat/sale' })).toBeDisabled()
    expect([clean, dirty, recent].every(existsSync)).toBe(true)

    await dialog.getByRole('button', { name: 'Supprimer 1 worktree(s)' }).click()
    await expect(dialog.getByRole('region', { name: 'Rapport' })).toContainText('1 worktree(s) supprimé(s)')
    expect(existsSync(clean)).toBe(false)
    expect(existsSync(dirty) && existsSync(recent)).toBe(true)
    expect(git(repo, 'branch', '--list', 'feat/propre')).toContain('feat/propre')
  } finally {
    await app.close()
  }
})

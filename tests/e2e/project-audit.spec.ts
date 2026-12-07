import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
import { electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-audit-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd }).toString().trim()

// CLAUDE.md existe : la proposition automatique du gabarit (#469) ne gêne pas ce parcours.
function makeRepo() {
  const repo = join(dir, 'projet')
  mkdirSync(repo)
  git(repo, 'init', '-qb', 'main')
  git(repo, 'config', 'user.name', 'Test')
  git(repo, 'config', 'user.email', 't@example.com')
  writeFileSync(join(repo, 'CLAUDE.md'), '@AGENTS.md\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'Initial')
  return repo
}

test('le bilan est en lecture seule, puis « Corriger » crée une branche à relire', async () => {
  const repo = makeRepo()
  const app = await _electron.launch(electronOptions(dir))
  const page = await app.firstWindow()
  try {
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
    await page.getByRole('button', { name: /^Commandes/ }).click()
    const search = page.getByRole('combobox', { name: /commande/i })
    await search.fill('Bilan de structure')
    await search.press('Enter')

    const dialog = page.getByRole('dialog', { name: /Bilan de structure/ })
    const items = dialog.getByRole('list', { name: 'Points vérifiés' }).getByRole('listitem')
    await expect(items).toHaveCount(7)
    await expect(items.filter({ hasText: 'CLAUDE.md pointe vers AGENTS.md' })).toContainText('OK')
    await expect(items.filter({ hasText: 'docs/SPEC.md présent' })).toContainText('À faire')
    expect(git(repo, 'status', '--porcelain')).toBe('')
    expect(git(repo, 'branch', '--list')).toBe('* main')

    await dialog.getByRole('button', { name: 'Corriger : docs/SPEC.md présent' }).click()
    await expect(items.filter({ hasText: 'docs/SPEC.md présent' }).getByRole('status')).toContainText('chore/structure-spec')
    const worktree = git(repo, 'worktree', 'list', '--porcelain').split('\n')
      .find((line, index, lines) => lines[index + 2] === 'branch refs/heads/chore/structure-spec')!.slice('worktree '.length)
    expect(readFileSync(join(worktree, 'docs/SPEC.md'), 'utf8')).toContain('# Spec :')
    expect(existsSync(join(repo, 'docs'))).toBe(false)
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
  } finally {
    await app.close()
  }
})

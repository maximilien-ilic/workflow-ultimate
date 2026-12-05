import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
import { electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-tpl-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd }).toString().trim()

function makeRepo(entry?: string) {
  const repo = join(dir, 'projet')
  mkdirSync(repo)
  git(repo, 'init', '-qb', 'main')
  git(repo, 'config', 'user.name', 'Test')
  git(repo, 'config', 'user.email', 't@example.com')
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }))
  if (entry) writeFileSync(join(repo, entry), 'existant\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'Initial')
  return repo
}

async function launch(repo: string) {
  const app = await _electron.launch(electronOptions(dir))
  const page = await app.firstWindow()
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  return { app, page }
}

test('propose le gabarit à l’ajout d’un projet sans fichier d’entrée et le crée sur une branche', async () => {
  const repo = makeRepo()
  const { app, page } = await launch(repo)
  try {
    const dialog = page.getByRole('region', { name: 'Gabarit du projet' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('list', { name: 'Fichiers proposés' }).getByRole('listitem')).toHaveText([
      'AGENTS.md', 'CLAUDE.md', 'docs/SPEC.md', '.claude/settings.json',
    ])
    expect(existsSync(join(repo, 'AGENTS.md'))).toBe(false)
    await dialog.getByRole('button', { name: 'Créer la branche' }).click()
    await expect(dialog.getByRole('status')).toContainText('chore/structure-projet')
    const worktree = git(repo, 'worktree', 'list', '--porcelain').split('\n')
      .find((line, index, lines) => lines[index + 2] === 'branch refs/heads/chore/structure-projet')!.slice('worktree '.length)
    expect(readFileSync(join(worktree, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n')
    expect(git(worktree, 'status', '--porcelain')).toBe('')
    expect(existsSync(join(repo, 'AGENTS.md'))).toBe(false)
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
  } finally {
    await app.close()
  }
})

test('ne propose rien quand un fichier d’entrée existe', async () => {
  const withEntry = makeRepo('CLAUDE.md')
  const first = await launch(withEntry)
  try {
    await expect(first.page.getByRole('treeitem', { selected: true })).toBeVisible()
    await expect(first.page.getByRole('region', { name: 'Gabarit du projet' })).toBeHidden()
  } finally {
    await first.app.close()
  }
})

test('« Plus tard » laisse le dépôt intact', async () => {
  const repo = makeRepo()
  const { app, page } = await launch(repo)
  try {
    const dialog = page.getByRole('region', { name: 'Gabarit du projet' })
    await dialog.getByRole('button', { name: 'Plus tard' }).click()
    await expect(dialog).toBeHidden()
    expect(git(repo, 'branch', '--list', 'chore/*')).toBe('')
    expect(git(repo, 'status', '--porcelain')).toBe('')
  } finally {
    await app.close()
  }
})

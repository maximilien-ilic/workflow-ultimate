import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { _electron, expect, test } from '@playwright/test'
import { electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-restructure-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd }).toString().trim()
const MAP = [
  { oldPath: 'notes/plan.md', newPath: 'docs/plan.md', role: 'product', referrers: ['README.md'] },
  { oldPath: 'notes/vieux.md', newPath: 'poubelle/vieux.md', role: 'dead', referrers: [] },
]

function makeRepo(withEntry = true) {
  const repo = join(dir, 'projet')
  mkdirSync(join(repo, 'notes'), { recursive: true })
  git(repo, 'init', '-qb', 'main')
  git(repo, 'config', 'user.name', 'Test')
  git(repo, 'config', 'user.email', 't@example.com')
  if (withEntry) writeFileSync(join(repo, 'CLAUDE.md'), '@AGENTS.md\n')
  writeFileSync(join(repo, 'README.md'), 'Le plan : notes/plan.md\n')
  writeFileSync(join(repo, 'notes/plan.md'), '# Plan\n')
  writeFileSync(join(repo, 'notes/vieux.md'), 'périmé\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'Initial')
  return repo
}

test('après l’import du dossier parent depuis Orca, les trois corrections préservent le dépôt principal', async () => {
  const repo = makeRepo(false)
  const profile = join(dir, 'config/orca/profiles/default')
  mkdirSync(profile, { recursive: true })
  const fixture = new DatabaseSync(join(profile, 'profile-state.db'))
  fixture.exec('CREATE TABLE profile_state_documents (domain TEXT PRIMARY KEY, payload TEXT)')
  const insert = fixture.prepare('INSERT INTO profile_state_documents VALUES (?, ?)')
  insert.run('repos', JSON.stringify([{ path: repo, id: 'projet', kind: 'git' }]))
  insert.run('settings', JSON.stringify({ workspaceDir: dir }))
  fixture.close()

  // L'agent simulé imprime la carte, comme `claude --print` le ferait.
  const agent = join(dir, 'agent')
  writeFileSync(agent, `#!/bin/sh\ncat <<'EOF'\nVoici la carte :\n${JSON.stringify(MAP)}\nEOF\n`, { mode: 0o700 })
  writeFileSync(join(dir, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  const app = await _electron.launch(electronOptions(dir, {
    PATH: dir + ':' + process.env.PATH,
    WU_CLAUDE_BIN: agent,
    WU_CODEX_BIN: '/bin/false',
  }))
  const page = await app.firstWindow()
  try {
    const importDialog = page.getByRole('dialog', { name: 'Importer depuis Orca' })
    await expect(importDialog.getByRole('checkbox', { name: /Utiliser le dossier des workspaces/ })).toBeChecked()
    await importDialog.getByRole('button', { name: 'Importer', exact: true }).click()
    const tree = page.getByRole('tree', { name: 'Projets et worktrees' })
    await tree.getByRole('treeitem', { name: 'main', level: 2 }).click()
    const template = page.getByRole('region', { name: 'Gabarit du projet' })
    await template.getByRole('button', { name: 'Créer la branche' }).click()
    await expect(template.getByRole('status')).toContainText('chore/structure-projet')

    await page.getByRole('button', { name: /^Commandes/ }).click()
    const search = page.getByRole('combobox', { name: /commande/i })
    await search.fill('Bilan de structure')
    await search.press('Enter')
    const audit = page.getByRole('dialog', { name: /Bilan de structure/ })
    await audit.getByRole('button', { name: 'Corriger : Un dossier specs/ pour les specs par tâche' }).click()
    await expect(audit.getByRole('status')).toContainText('chore/structure-task-specs')
    await audit.getByRole('button', { name: 'Restructurer avec un agent' }).click()

    const dialog = page.getByRole('dialog', { name: /Restructurer/ })
    await dialog.getByRole('button', { name: 'Analyser avec l’agent' }).click()
    const rows = dialog.getByRole('list', { name: 'Carte de migration' }).getByRole('listitem')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(1)).toContainText('_archive/notes/vieux.md')
    const apply = dialog.getByRole('button', { name: /^Appliquer et ouvrir la PR/ })
    await expect(apply).toBeDisabled()
    expect(git(repo, 'branch', '--list', 'chore/restructure-icm')).toBe('')

    await rows.first().getByRole('checkbox').check()
    await apply.click()
    await expect(dialog.getByRole('status').filter({ hasText: 'Branche chore/restructure-icm' })).toContainText('La PR n’a pas pu s’ouvrir')
    const worktree = git(repo, 'worktree', 'list', '--porcelain').split('\n')
      .find((line, index, lines) => lines[index + 2] === 'branch refs/heads/chore/restructure-icm')!.slice('worktree '.length)
    expect(readFileSync(join(worktree, 'docs/plan.md'), 'utf8')).toBe('# Plan\n')
    expect(readFileSync(join(worktree, 'README.md'), 'utf8')).toBe('Le plan : docs/plan.md\n')
    expect(existsSync(join(worktree, 'notes/vieux.md'))).toBe(true)
    expect(existsSync(join(worktree, '_archive'))).toBe(false)
    expect(existsSync(join(repo, 'docs'))).toBe(false)
    expect(git(repo, 'status', '--porcelain')).toBe('')
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
  } finally {
    await app.close()
  }
})

test('une carte invalide de l’agent est refusée sans rien créer', async () => {
  const repo = makeRepo()
  const agent = join(dir, 'agent')
  writeFileSync(agent, '#!/bin/sh\necho \'[{"oldPath":"notes/plan.md","newPath":"../dehors.md","role":"product","referrers":[]}]\'\n', { mode: 0o700 })
  const app = await _electron.launch(electronOptions(dir, { WU_CLAUDE_BIN: agent }))
  const page = await app.firstWindow()
  try {
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
    await page.getByRole('button', { name: /^Commandes/ }).click()
    const search = page.getByRole('combobox', { name: /commande/i })
    await search.fill('Bilan de structure')
    await search.press('Enter')
    await page.getByRole('dialog', { name: /Bilan de structure/ }).getByRole('button', { name: 'Restructurer avec un agent' }).click()
    const dialog = page.getByRole('dialog', { name: /Restructurer/ })
    await dialog.getByRole('button', { name: 'Analyser avec l’agent' }).click()
    await expect(dialog.getByRole('alert')).toContainText('Carte de migration invalide')
    expect(git(repo, 'branch', '--list')).toBe('* main')
  } finally {
    await app.close()
  }
})

test('après le refus d’une base modifiée, le dialogue relance l’analyse avec une carte neuve toute décochée', async () => {
  const repo = makeRepo()
  const agent = join(dir, 'agent')
  writeFileSync(agent, `#!/bin/sh\ncat <<'EOF'\n${JSON.stringify(MAP)}\nEOF\n`, { mode: 0o700 })
  const app = await _electron.launch(electronOptions(dir, { WU_CLAUDE_BIN: agent }))
  const page = await app.firstWindow()
  try {
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
    await page.getByRole('button', { name: /^Commandes/ }).click()
    const search = page.getByRole('combobox', { name: /commande/i })
    await search.fill('Bilan de structure')
    await search.press('Enter')
    await page.getByRole('dialog', { name: /Bilan de structure/ }).getByRole('button', { name: 'Restructurer avec un agent' }).click()
    const dialog = page.getByRole('dialog', { name: /Restructurer/ })
    await dialog.getByRole('button', { name: 'Analyser avec l’agent' }).click()
    const rows = dialog.getByRole('list', { name: 'Carte de migration' }).getByRole('listitem')
    await expect(rows).toHaveCount(2)
    await rows.first().getByRole('checkbox').check()

    // La base avance pendant que la carte est affichée : l'application est refusée.
    writeFileSync(join(repo, 'autre.md'), 'nouveau\n')
    git(repo, 'add', '-A')
    git(repo, 'commit', '-qm', 'La base avance')
    await dialog.getByRole('button', { name: /^Appliquer et ouvrir la PR/ }).click()
    await expect(dialog.getByRole('alert')).toContainText('relancez l’analyse')
    expect(git(repo, 'branch', '--list')).toBe('* main')

    await dialog.getByRole('button', { name: 'Relancer l’analyse' }).click()
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await expect(rows).toHaveCount(2)
    await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(0)
    await rows.first().getByRole('checkbox').check()
    await dialog.getByRole('button', { name: /^Appliquer et ouvrir la PR/ }).click()
    await expect(dialog.getByRole('status').filter({ hasText: 'Branche chore/restructure-icm' })).toBeVisible()
  } finally {
    await app.close()
  }
})

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { _electron, expect, type Page } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

test('propose la sélection Orca au premier lancement et réutilise le dossier des workspaces', async ({ profileDir }) => {
  const config = join(profileDir, 'config')
  const source = join(config, 'orca/profiles/default/profile-state.db')
  const repo = join(profileDir, 'alpha')
  const other = join(profileDir, 'beta')
  const linked = join(profileDir, 'lié')
  const workspaceDir = join(profileDir, 'workspaces')
  const replacement = join(profileDir, 'autres-workspaces')
  const removed = join(profileDir, 'à-retirer')
  for (const path of [repo, other, join(config, 'orca/profiles/default')])
    mkdirSync(path, { recursive: true })
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd })
  for (const path of [repo, other]) {
    git(path, 'init', '-q', '-b', 'main')
    git(
      path,
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.test',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'initial',
    )
  }
  git(repo, 'worktree', 'add', '-q', '-b', 'feature', linked)
  git(other, 'worktree', 'add', '-q', '-b', 'supprimée', removed)
  const fixture = new DatabaseSync(source)
  fixture.exec('CREATE TABLE profile_state_documents (domain TEXT PRIMARY KEY, payload TEXT)')
  const insert = fixture.prepare('INSERT INTO profile_state_documents VALUES (?, ?)')
  insert.run(
    'repos',
    JSON.stringify([
      { path: repo, id: 'alpha', kind: 'git' },
      { path: other, id: 'beta', kind: 'git' },
    ]),
  )
  insert.run(
    'worktreeMeta',
    JSON.stringify({
      ['alpha::' + linked]: { displayName: 'Lié existant' },
      ['beta::' + removed]: { displayName: 'À retirer avant confirmation' },
      ['alpha::' + join(profileDir, 'absent')]: { displayName: 'Volet périmé' },
    }),
  )
  insert.run('settings', JSON.stringify({ workspaceDir }))
  fixture.close()
  const launch = () =>
    _electron.launch(electronOptions(profileDir))

  const app = await launch()
  try {
    const page = await app.firstWindow()
    const dialog = page.getByRole('dialog', { name: 'Importer depuis Orca' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('checkbox', { name: 'Lié existant' })).toBeChecked()
    await expect(dialog.getByText('Volet périmé')).toHaveCount(0)
    await expect(dialog.getByRole('checkbox', { name: 'À retirer avant confirmation' })).toBeChecked()
    await expect(dialog.getByText(workspaceDir, { exact: false })).toBeVisible()
    const changed = new DatabaseSync(source)
    changed.prepare("UPDATE profile_state_documents SET payload = ? WHERE domain = 'settings'")
      .run(JSON.stringify({ workspaceDir: replacement }))
    changed.close()
    const before = readFileSync(source)
    git(other, 'worktree', 'remove', removed)
    await dialog.getByRole('checkbox', { name: 'beta', exact: true }).uncheck()
    await dialog.getByRole('button', { name: 'Importer', exact: true }).click()
    await expect(dialog).toBeHidden()
    const tree = page.getByRole('tree', { name: 'Projets et worktrees' })
    await expect(tree.getByRole('treeitem', { name: 'alpha', exact: true })).toHaveCount(1)
    await expect(tree.getByRole('treeitem', { name: 'beta', exact: true })).toHaveCount(0)
    const [project] = await page.evaluate(() => window.wu.invoke('projects:list', {}))
    const created = await page.evaluate(
      (projectId) => window.wu.invoke('worktrees:create', { projectId, branch: 'nouveau', create: true }),
      project!.id,
    )
    expect(created).toBe(join(workspaceDir, 'alpha/nouveau'))

    await page.reload()
    await expect(dialog).toBeHidden()
    await page.getByRole('button', { name: /^Commandes/ }).click()
    const search = page.getByRole('combobox', { name: 'Rechercher une commande' })
    await search.fill('orca')
    await search.press('Enter')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText(replacement, { exact: false })).toBeVisible()
    await dialog.getByRole('button', { name: 'Importer', exact: true }).click()
    await expect(tree.getByRole('treeitem', { name: 'alpha', exact: true })).toHaveCount(1)
    await expect(tree.getByRole('treeitem', { name: 'beta', exact: true })).toHaveCount(1)
    const createdAfterReimport = await page.evaluate(
      (projectId) => window.wu.invoke('worktrees:create', { projectId, branch: 'autre', create: true }),
      project!.id,
    )
    expect(createdAfterReimport).toBe(join(replacement, 'alpha/autre'))
    expect(readFileSync(source)).toEqual(before)
  } finally {
    await app.close()
  }
})

test('un dossier de workspaces imbriqué est refusé, puis réinitialisé depuis l’import Orca, y compris après redémarrage', async ({ profileDir }) => {
  const config = join(profileDir, 'config')
  const source = join(config, 'orca/profiles/default/profile-state.db')
  const repo = join(profileDir, 'alpha')
  const nested = join(repo, 'ws')
  mkdirSync(join(config, 'orca/profiles/default'), { recursive: true })
  mkdirSync(nested, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args])
  git('init', '-q', '-b', 'main')
  git('-c', 'user.name=test', '-c', 'user.email=test@example.test', 'commit', '-q', '--allow-empty', '-m', 'initial')
  const fixture = new DatabaseSync(source)
  fixture.exec('CREATE TABLE profile_state_documents (domain TEXT PRIMARY KEY, payload TEXT)')
  const insert = fixture.prepare('INSERT INTO profile_state_documents VALUES (?, ?)')
  insert.run('repos', JSON.stringify([{ path: repo, id: 'alpha', kind: 'git' }]))
  insert.run('settings', JSON.stringify({ workspaceDir: nested }))
  fixture.close()
  const create = (page: Page, projectId: string, branch: string) =>
    page.evaluate(([id, name]) => window.wu.invoke('worktrees:create', { projectId: id!, branch: name!, create: true }), [projectId, branch])

  let app = await _electron.launch(electronOptions(profileDir))
  try {
    let page = await app.firstWindow()
    const dialog = page.getByRole('dialog', { name: 'Importer depuis Orca' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Importer', exact: true }).click()
    await expect(dialog).toBeHidden()
    const [project] = await page.evaluate(() => window.wu.invoke('projects:list', {}))
    await expect(create(page, project!.id, 'un')).rejects.toThrow(/Revenir au dossier des workspaces par défaut/)

    const reopen = async () => {
      await page.getByRole('button', { name: /^Commandes/ }).click()
      const search = page.getByRole('combobox', { name: 'Rechercher une commande' })
      await search.fill('orca')
      await search.press('Enter')
      await expect(dialog).toBeVisible()
    }
    await reopen()
    await dialog.getByRole('button', { name: 'Fermer' }).click()
    await expect(create(page, project!.id, 'deux')).rejects.toThrow(/dépôt Git/)

    await reopen()
    await dialog.getByRole('checkbox', { name: 'Utiliser le dossier des workspaces', exact: false }).uncheck()
    await dialog.getByRole('checkbox', { name: 'Revenir au dossier des workspaces par défaut' }).check()
    await dialog.getByRole('button', { name: 'Importer', exact: true }).click()
    await expect(dialog).toBeHidden()
    const created = await create(page, project!.id, 'trois')
    expect(created.startsWith(repo + '/')).toBe(false)

    await app.close()
    app = await _electron.launch(electronOptions(profileDir))
    page = await app.firstWindow()
    const [again] = await page.evaluate(() => window.wu.invoke('projects:list', {}))
    expect((await create(page, again!.id, 'quatre')).startsWith(repo + '/')).toBe(false)
  } finally {
    await app.close()
  }
})

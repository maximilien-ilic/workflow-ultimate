import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
import { electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

// Config et données isolées : jamais la vraie config de l'utilisateur, et pas de collision
// avec le verrou d'instance unique des autres tests lancés en parallèle.
const launch = (env: NodeJS.ProcessEnv = {}) =>
  _electron.launch(electronOptions(dir, env))

test('un projet ajouté survit au redémarrage, puis se retire', async () => {
  const repo = join(dir, 'mon-repo')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', repo])

  let app = await launch()
  let window = await app.firstWindow()
  await window.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await window.reload()
  await expect(window.getByRole('tree', { name: 'Projets et worktrees' })).toContainText('mon-repo')
  await app.close()

  app = await launch()
  window = await app.firstWindow()
  const list = window.getByRole('tree', { name: 'Projets et worktrees' })
  await expect(list).toContainText('mon-repo')
  await window.getByRole('button', { name: 'Plus d’actions pour mon-repo' }).click()
  await window.getByRole('button', { name: 'Retirer mon-repo' }).click()
  await expect(window.getByText('Aucun projet.')).toBeVisible()
  await expect(window.getByText('Ou déposez un dossier ici.')).toBeVisible()
  await app.close()
})

test('un dépôt déplacé se retire au clavier sans retirer les autres projets', async () => {
  const moved = join(dir, 'depot-deplace')
  const other = join(dir, 'autre-depot')
  for (const repo of [moved, other]) execFileSync('git', ['init', '-q', repo])

  const app = await launch()
  try {
    const window = await app.firstWindow()
    for (const repo of [moved, other]) {
      await window.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    }
    renameSync(moved, join(dir, 'nouvel-emplacement'))
    await window.reload()

    const tree = window.getByRole('tree', { name: 'Projets et worktrees' })
    const project = tree.getByRole('treeitem', { name: 'depot-deplace' })
    const otherProject = tree.getByRole('treeitem', { name: 'autre-depot' })
    await expect(window.getByRole('alert').filter({ hasText: 'depot-deplace' })).toBeVisible()
    await expect(otherProject).toBeVisible()

    const more = window.getByRole('button', { name: 'Plus d’actions pour depot-deplace' })
    const remove = window.getByRole('button', { name: 'Retirer depot-deplace' })
    await expect(remove).toBeHidden()
    await project.press('Tab')
    await expect(more).toBeFocused()
    await more.press('Enter')
    await window.keyboard.press('Tab')
    await expect(remove).toBeFocused()
    await window.keyboard.press('Enter')
    await expect(project).toHaveCount(0)
    await expect(otherProject).toBeVisible()
    expect(await window.evaluate(() => window.wu.invoke('projects:list', {}))).toEqual([
      expect.objectContaining({ path: other }),
    ])
  } finally {
    await app.close()
  }
})

test("un dossier qui n'est pas un dépôt git est refusé avec un message clair", async () => {
  const plain = join(dir, 'pas-git')
  mkdirSync(plain)
  const app = await launch()
  const window = await app.firstWindow()
  const error = await window.evaluate(
    (path) =>
      window.wu.invoke('projects:add', { path }).then(
        () => 'accepté',
        (e: Error) => e.message,
      ),
    plain,
  )
  expect(error).toContain("n'est pas un dépôt git")
  await app.close()
})


test('un rafraîchissement énumère une fois chaque projet, même si un état Git échoue', async () => {
  const repos = [join(dir, 'projet-alpha'), join(dir, 'projet-beta')]
  for (const repo of repos) execFileSync('git', ['init', '-q', '-b', 'main', repo])

  const bin = join(dir, 'bin')
  const log = join(dir, 'git.log')
  mkdirSync(bin)
  writeFileSync(log, '')
  writeFileSync(join(bin, 'git'), `#!/bin/sh
if [ "$1" = "-C" ] && [ "$3" = "worktree" ] && [ "$4" = "list" ]; then
  printf '%s\n' "$2" >> "$WU_GIT_LOG"
fi
if [ "$PWD" = "$WU_FAIL_STATUS" ] && [ "$3" = "status" ]; then
  exit 1
fi
exec "$WU_REAL_GIT" "$@"
`, { mode: 0o700 })
  const app = await launch({
    PATH: bin + ':' + process.env['PATH'],
    WU_GIT_LOG: log,
    WU_FAIL_STATUS: repos[0],
    WU_REAL_GIT: execFileSync('which', ['git'], { encoding: 'utf8' }).trim(),
  })
  try {
    const page = await app.firstWindow()
    for (const repo of repos) await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    const now = Date.now()
    await page.clock.install({ time: now })
    await page.clock.pauseAt(now + 1_000)
    const tree = page.getByRole('tree', { name: 'Projets et worktrees' })
    // Le panneau de PR du projet sélectionné énumère aussi les worktrees (review:pr), selon que son
    // minuteur tombe pendant l'avance de l'horloge ou non : on le masque, ce test ne vise que le rafraîchissement.
    await page.getByRole('button', { name: 'Contexte' }).click()
    async function reloadUntilListed() {
      await page.reload()
      await page.clock.runFor(500)
      await expect(tree.getByRole('treeitem', { name: 'projet-alpha', exact: true })).toBeVisible()
      await expect(tree.getByRole('treeitem', { name: 'projet-beta', exact: true })).toBeVisible()
      await expect(tree.getByRole('treeitem', { name: /main/ })).toHaveCount(2)
      await expect(page.getByRole('region', { name: 'Pull request' })).toHaveCount(0)
    }
    // Le rafraîchissement de la page d'origine peut encore énumérer : on attend qu'une page neuve
    // (horloge figée, donc sans sondage) ait fini le sien avant de vider le journal.
    await reloadUntilListed()
    writeFileSync(log, '')
    await reloadUntilListed()
    expect(readFileSync(log, 'utf8').trim().split('\n').sort()).toEqual(repos)
  } finally {
    await app.close()
  }
})

test('annuler le retrait d’un projet conserve sa tâche locale', async () => {
  const repo = join(dir, 'avec-taches')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  const app = await launch()
  try {
    const page = await app.firstWindow()
    const { id } = await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.evaluate((projectId) => window.wu.invoke('tasks:create', {
      projectId, title: 'Notes à conserver', body: 'Une tâche locale',
    }), id)
    await page.reload()

    const more = page.getByRole('button', { name: 'Plus d’actions pour avec-taches' })
    const remove = page.getByRole('button', { name: 'Retirer avec-taches' })
    async function openRemoval() {
      await more.press('Enter')
      await remove.press('Enter')
    }
    const confirmation = page.getByRole('dialog', { name: 'Retirer le projet avec-taches' })
    await openRemoval()
    await expect(confirmation).toBeVisible()
    await expect(confirmation).toContainText('La tâche de ce projet sera supprimée.')
    await expect(confirmation.getByRole('button', { name: 'Annuler' })).toBeFocused()
    // Le navigateur peut livrer close après que l’utilisateur a commencé à rouvrir le menu.
    const delayedClose = await confirmation.evaluateHandle((dialog) => ({
      deliver: new Promise<() => void>((resolve) => {
        dialog.addEventListener('close', (event) => {
          event.stopImmediatePropagation()
          resolve(() => dialog.dispatchEvent(new Event('close')))
        }, { capture: true, once: true })
      }),
    }))
    await page.keyboard.press('Enter')
    await expect(confirmation).toBeHidden()
    await expect(more).toBeFocused()
    await expect(page.evaluate((projectId) => window.wu.invoke('projects:remove', { id: projectId }), id))
      .rejects.toThrow(/confirmer/)
    expect(await page.evaluate((projectId) => window.wu.invoke('tasks:list', { projectId }), id))
      .toEqual([expect.objectContaining({ title: 'Notes à conserver' })])

    await more.press('Enter')
    await page.keyboard.press('Tab')
    await expect(remove).toBeFocused()
    await delayedClose.evaluate(async ({ deliver }) => (await deliver)())
    await expect(remove).toBeFocused()
    await page.keyboard.press('Enter')
    const confirm = confirmation.getByRole('button', { name: 'Retirer le projet et ses tâches' })
    await expect(confirm).toBeEnabled()
    await confirm.press('Enter')
    await expect(page.getByText('Aucun projet.')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Projets' }).getByRole('button', { name: 'Ajouter un dépôt…' })).toBeFocused()
  } finally {
    await app.close()
  }
})

test('le focus attend la fin d’un scan en cours quand on retire le dernier projet', async () => {
  const repo = join(dir, 'dernier')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  const app = await launch()
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    // Le sélecteur natif reste ouvert : projects:pick n’a pas répondu.
    await app.evaluate(({ dialog }) => {
      const held = globalThis as unknown as { releasePick?: () => void }
      dialog.showOpenDialog = () => new Promise((resolve) => {
        held.releasePick = () => resolve({ canceled: true, filePaths: [] })
      }) as never
    })
    const sidebar = page.getByRole('region', { name: 'Projets' })
    await sidebar.getByRole('button', { name: 'Scanner un dossier…' }).click()
    await expect(sidebar.getByRole('button', { name: 'Ajouter un dépôt…' })).toBeDisabled()
    const more = page.getByRole('button', { name: 'Plus d’actions pour dernier' })
    await more.press('Enter')
    await page.getByRole('button', { name: 'Retirer dernier' }).press('Enter')
    await expect(page.getByText('Aucun projet.')).toBeVisible()
    await app.evaluate(() => (globalThis as unknown as { releasePick: () => void }).releasePick())
    await expect(sidebar.getByRole('button', { name: 'Ajouter un dépôt…' })).toBeFocused()
  } finally {
    await app.close()
  }
})

test('la description d’un worktree conserve son identifiant quand un autre projet est replié', async () => {
  const alpha = join(dir, 'alpha')
  const beta = join(dir, 'beta avec espaces')
  execFileSync('git', ['init', '-q', '-b', 'alpha-main', alpha])
  execFileSync('git', ['init', '-q', '-b', 'beta-main', beta])

  const app = await launch()
  try {
    const page = await app.firstWindow()
    for (const repo of [alpha, beta]) await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()

    const tree = page.getByRole('tree', { name: 'Projets et worktrees' })
    const alphaProject = tree.getByRole('treeitem', { name: 'alpha', exact: true })
    const betaWorktree = tree.getByRole('treeitem', { name: 'beta-main', exact: true })
    await expect(betaWorktree).toHaveAccessibleDescription('Propre')
    const descriptionId = await betaWorktree.getAttribute('aria-describedby')
    expect(descriptionId).toBeTruthy()
    await alphaProject.press('Enter')
    await expect(tree.getByRole('treeitem', { name: 'alpha-main', exact: true })).toHaveCount(0)
    await expect(betaWorktree).toHaveAttribute('aria-describedby', descriptionId!)
    await expect(betaWorktree).toHaveAccessibleDescription('Propre')
  } finally {
    await app.close()
  }
})

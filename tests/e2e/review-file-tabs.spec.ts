import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, type ElectronApplication, expect, test } from '@playwright/test'
import { electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-file-tabs-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('ouvre un fichier en onglet, l’édite, ouvre son diff et tous les fichiers modifiés', async () => {
  const repo = join(dir, 'proj')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  writeFileSync(join(repo, 'calc.ts'), 'export const total = 1 + 1\n')
  writeFileSync(join(repo, 'zeta.ts'), 'export const zeta = 1\n')
  writeFileSync(join(repo, 'intact.ts'), 'export const intact = 1\n')
  git('add', '.')
  git('config', 'user.name', 't')
  git('config', 'user.email', 't@t')
  git('commit', '-qm', 'base')
  git('switch', '-q', '-c', 'feat/1-calc')
  writeFileSync(join(repo, 'calc.ts'), 'export const total = 40 + 2\n')
  writeFileSync(join(repo, 'zeta.ts'), 'export const zeta = 2\n')

  const app = await _electron.launch(electronOptions(dir))
  const page = await app.firstWindow()
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  await page.getByRole('button', { name: 'Terminal dans proj' }).click()
  await page.locator('.terminal-host').first().click()
  await page.keyboard.press('Control+Shift+G')
  const review = page.getByRole('region', { name: 'Diff du worktree' })
  await expect(review.getByRole('list', { name: 'Fichiers modifiés' }).getByRole('listitem')).toHaveCount(2)
  const excludedFile = review.getByRole('checkbox', { name: 'Inclure zeta.ts dans le commit' })
  await expect(excludedFile).toBeChecked()
  await excludedFile.uncheck()

  await review.getByRole('button', { name: 'Ouvrir calc.ts dans un onglet' }).click()
  const tab = review.getByRole('tab', { name: 'calc.ts' })
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  const fileEditor = review.getByRole('textbox', { name: 'Fichier calc.ts' })
  await expect(review.locator('.review-file-editor')).toContainText('40 + 2')
  await expect(review.getByRole('button', { name: 'Enregistrer' })).toHaveCount(0) // lecture seule d’abord

  await review.getByRole('button', { name: 'Modifier' }).click()
  await fileEditor.focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('// edité')
  await expect(review.getByText('Modifié, non enregistré')).toBeVisible()
  await review.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(review.getByText('Modifié, non enregistré')).toHaveCount(0)
  expect(readFileSync(join(repo, 'calc.ts'), 'utf8')).toContain('// edité')

  // Un second enregistrement passe : l'empreinte suit ce que l'onglet vient d'écrire.
  await fileEditor.focus()
  await page.keyboard.type(' deux fois')
  await review.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(review.getByText('Modifié, non enregistré')).toHaveCount(0)
  expect(readFileSync(join(repo, 'calc.ts'), 'utf8')).toContain('// edité deux fois')

  await review.getByRole('button', { name: 'Voir le diff' }).click()
  await expect(review.getByRole('tab', { name: 'Diff' })).toHaveAttribute('aria-selected', 'true')
  await expect(excludedFile).not.toBeChecked()
  await review.getByRole('textbox', { name: 'Message de commit' }).fill('feat: mettre à jour calc')
  await review.getByRole('button', { name: 'Commiter', exact: true }).click()
  await expect(review.getByText(/^Commit [0-9a-f]{7} créé\.$/)).toBeVisible()
  expect(readFileSync(join(repo, 'calc.ts'), 'utf8')).toContain('// edité deux fois')
  expect(readFileSync(join(repo, 'zeta.ts'), 'utf8')).toContain('zeta = 2')
  expect(execFileSync('git', ['status', '--short'], { cwd: repo, encoding: 'utf8' })).toContain('zeta.ts')
  await expect(review.locator('.editor.modified')).toContainText('// edité')

  await review.getByRole('button', { name: 'Ouvrir tous les fichiers modifiés' }).click()
  await expect(review.getByRole('tab')).toHaveText(['Diff', 'calc.ts', 'zeta.ts'])
  await review.getByRole('tab', { name: 'zeta.ts' }).click()
  await expect(review.locator('.review-file-editor').last()).toContainText('zeta = 2')
  await review.getByRole('button', { name: 'Fermer zeta.ts' }).click()
  await expect(review.getByRole('tab')).toHaveText(['Diff', 'calc.ts'])
  await app.close()
})

test('réinclut un fichier exclu qui disparaît puis réapparaît dans la comparaison', async () => {
  const repo = join(dir, 'proj')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  writeFileSync(join(repo, 'calc.ts'), 'export const total = 1 + 1\n')
  writeFileSync(join(repo, 'zeta.ts'), 'export const zeta = 1\n')
  git('add', '.')
  git('config', 'user.name', 't')
  git('config', 'user.email', 't@t')
  git('commit', '-qm', 'base')
  git('switch', '-q', '-c', 'feat/1-calc')
  writeFileSync(join(repo, 'calc.ts'), 'export const total = 40 + 2\n')
  writeFileSync(join(repo, 'zeta.ts'), 'export const zeta = 2\n')

  const app = await _electron.launch(electronOptions(dir))
  const page = await app.firstWindow()
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  await page.getByRole('button', { name: 'Terminal dans proj' }).click()
  await page.locator('.terminal-host').first().click()
  await page.keyboard.press('Control+Shift+G')
  const review = page.getByRole('region', { name: 'Diff du worktree' })
  const excludedFile = review.getByRole('checkbox', { name: 'Inclure zeta.ts dans le commit' })
  await excludedFile.uncheck()
  await review.getByRole('button', { name: 'Ouvrir calc.ts dans un onglet' }).click()
  const fileEditor = review.getByRole('textbox', { name: 'Fichier calc.ts' })
  await review.getByRole('button', { name: 'Modifier' }).click()
  await fileEditor.focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('// edité')
  await app.evaluate(({ ipcMain }) => {
    type Handler = (...args: unknown[]) => unknown
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers
    const comparison = handlers.get('review:comparison')!
    ipcMain.removeHandler('review:comparison')
    let reload = 0
    ipcMain.handle('review:comparison', async (...args) => {
      const changes = await comparison(...args) as { files: { path: string }[] }
      if (++reload !== 1) return changes
      return { ...changes, files: changes.files.filter(({ path }) => path !== 'zeta.ts') }
    })
  })
  await review.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(review.getByText('Modifié, non enregistré')).toHaveCount(0)
  await fileEditor.focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' encore')
  await review.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(review.getByText('Modifié, non enregistré')).toHaveCount(0)
  await review.getByRole('button', { name: 'Voir le diff' }).click()
  await expect(excludedFile).toBeChecked()
  await app.close()
})

test('garde non enregistrée la saisie faite pendant un enregistrement, sans écriture concurrente', async () => {
  const repo = join(dir, 'proj')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  writeFileSync(join(repo, 'calc.ts'), 'export const total = 1 + 1\n')
  git('add', '.')
  git('config', 'user.name', 't')
  git('config', 'user.email', 't@t')
  git('commit', '-qm', 'base')
  writeFileSync(join(repo, 'calc.ts'), 'export const total = 40 + 2\n')

  const app = await _electron.launch(electronOptions(dir))
  const page = await app.firstWindow()
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  await page.getByRole('button', { name: 'Terminal dans proj' }).click()
  await page.locator('.terminal-host').first().click()
  await page.keyboard.press('Control+Shift+G')
  const review = page.getByRole('region', { name: 'Diff du worktree' })
  await review.getByRole('button', { name: 'Ouvrir calc.ts dans un onglet' }).click()
  await expect(review.locator('.review-file-editor')).toContainText('40 + 2')

  // Chaque écriture attend le signal du test.
  await app.evaluate(({ ipcMain }) => {
    type Handler = (...args: unknown[]) => unknown
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers
    const write = handlers.get('review:writeFile')!
    ipcMain.removeHandler('review:writeFile')
    ipcMain.handle('review:writeFile', async (...args) => {
      await new Promise<void>((resolve) => ipcMain.once('e2e:confirm-write', () => resolve()))
      return write(...args)
    })
  })
  const writesInFlight = () => app.evaluate(({ ipcMain }) => ipcMain.listenerCount('e2e:confirm-write'))
  const confirmWrite = () => app.evaluate(({ ipcMain }) => { ipcMain.emit('e2e:confirm-write') })
  const save = review.getByRole('button', { name: 'Enregistrer' })
  const unsaved = review.getByText('Modifié, non enregistré')
  const fileEditor = review.getByRole('textbox', { name: 'Fichier calc.ts' })

  await review.getByRole('button', { name: 'Modifier' }).click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('// envoyé')
  await save.click()
  await expect.poll(writesInFlight).toBe(1)

  await fileEditor.focus()
  await page.keyboard.type(' ajouté')
  await page.keyboard.press('Control+s')
  await expect(save).toBeDisabled()
  expect(await writesInFlight()).toBe(1)

  await confirmWrite()
  await expect(save).toBeEnabled()
  await expect(unsaved).toBeVisible()
  expect(readFileSync(join(repo, 'calc.ts'), 'utf8')).not.toContain('ajouté')

  // La version suivante s'enregistre avec l'empreinte confirmée.
  await fileEditor.focus()
  await page.keyboard.press('Control+s')
  await expect.poll(writesInFlight).toBe(1)
  await confirmWrite()
  await expect(unsaved).toHaveCount(0)
  await expect(review.getByRole('alert')).toHaveCount(0)
  expect(readFileSync(join(repo, 'calc.ts'), 'utf8')).toContain('// envoyé ajouté')
  await app.close()
})

test('un enregistrement terminé après changement de worktree garde la nouvelle revue', async () => {
  const repos = ['ancien', 'nouveau'].map((name) => {
    const repo = join(dir, name)
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
    execFileSync('git', ['init', '-q', '-b', 'main', repo])
    writeFileSync(join(repo, 'note.ts'), `export const note = '${name}'\n`)
    git('add', '.')
    git('config', 'user.name', 't')
    git('config', 'user.email', 't@t')
    git('commit', '-qm', 'base')
    git('switch', '-q', '-c', 'feat/change')
    writeFileSync(join(repo, 'note.ts'), `export const note = '${name}-changed'\n`)
    return repo
  })
  const app = await _electron.launch(electronOptions(dir))
  const page = await app.firstWindow()
  for (const repo of repos) await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  await page.getByRole('button', { name: 'Terminal dans ancien' }).click()
  await page.locator('.terminal-host').first().click()
  await page.keyboard.press('Control+Shift+G')
  const review = page.getByRole('region', { name: 'Diff du worktree' })
  await review.getByRole('button', { name: 'Ouvrir note.ts dans un onglet' }).click()
  await review.getByRole('button', { name: 'Modifier' }).click()
  const editor = review.getByRole('textbox', { name: 'Fichier note.ts' })
  await editor.focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('// saved')
  await app.evaluate(({ ipcMain }) => {
    type Handler = (...args: unknown[]) => unknown
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers
    const write = handlers.get('review:writeFile')!
    ipcMain.removeHandler('review:writeFile')
    ipcMain.handle('review:writeFile', async (...args) => {
      await new Promise<void>((resolve) => ipcMain.once('e2e:confirm-write', resolve))
      return write(...args)
    })
  })
  await review.getByRole('button', { name: 'Enregistrer' }).click()
  await expect.poll(() => app.evaluate(({ ipcMain }) => ipcMain.listenerCount('e2e:confirm-write'))).toBe(1)
  await page.keyboard.press('Control+Shift+o')
  const picker = page.getByRole('dialog', { name: 'Projets et worktrees' })
  await picker.getByRole('combobox').fill('nouveau')
  await picker.getByRole('combobox').press('Enter')
  await expect(picker).toBeHidden()
  await expect(review.locator('.editor.modified')).toContainText('nouveau-changed')
  await app.evaluate(({ ipcMain }) => ipcMain.emit('e2e:confirm-write'))
  await expect(review.locator('.editor.modified')).toContainText('nouveau-changed')
  await expect(review.locator('.editor.modified')).not.toContainText('ancien-changed')
  await app.close()
})

// Ouvre la revue de « ancien » avec une sauvegarde en attente, puis bascule sur « nouveau ».
async function saveInAncienThenSwitch(onBeforeSwitch: (app: ElectronApplication) => Promise<void> = async () => {}) {
  const repos = ['ancien', 'nouveau'].map((name) => {
    const repo = join(dir, name)
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
    execFileSync('git', ['init', '-q', '-b', 'main', repo])
    writeFileSync(join(repo, 'note.ts'), `export const note = '${name}'\n`)
    git('add', '.')
    git('config', 'user.name', 't')
    git('config', 'user.email', 't@t')
    git('commit', '-qm', 'base')
    git('switch', '-q', '-c', 'feat/change')
    writeFileSync(join(repo, 'note.ts'), `export const note = '${name}-changed'\n`)
    return repo
  })
  const app = await _electron.launch(electronOptions(dir))
  const page = await app.firstWindow()
  for (const repo of repos) await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  await page.getByRole('button', { name: 'Terminal dans ancien' }).click()
  await page.locator('.terminal-host').first().click()
  await page.keyboard.press('Control+Shift+G')
  const review = page.getByRole('region', { name: 'Diff du worktree' })
  await review.getByRole('button', { name: 'Ouvrir note.ts dans un onglet' }).click()
  await review.getByRole('button', { name: 'Modifier' }).click()
  await review.getByRole('textbox', { name: 'Fichier note.ts' }).focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('// saved')
  await app.evaluate(({ ipcMain }) => {
    type Handler = (...args: unknown[]) => unknown
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers
    const write = handlers.get('review:writeFile')!
    ipcMain.removeHandler('review:writeFile')
    ipcMain.handle('review:writeFile', async (...args) => {
      await new Promise<void>((resolve) => ipcMain.once('e2e:confirm-write', resolve))
      return write(...args)
    })
  })
  await review.getByRole('button', { name: 'Enregistrer' }).click()
  await expect.poll(() => app.evaluate(({ ipcMain }) => ipcMain.listenerCount('e2e:confirm-write'))).toBe(1)
  await onBeforeSwitch(app)
  await page.keyboard.press('Control+Shift+o')
  const picker = page.getByRole('dialog', { name: 'Projets et worktrees' })
  await picker.getByRole('combobox').fill('nouveau')
  await picker.getByRole('combobox').press('Enter')
  await expect(picker).toBeHidden()
  return { app, page, review }
}

test('un enregistrement terminé avant la fin du chargement de la nouvelle revue ne la rend pas obsolète', async () => {
  const { app, review } = await saveInAncienThenSwitch(async (electron) => {
    await electron.evaluate(({ ipcMain }) => {
      type Handler = (...args: unknown[]) => unknown
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers
      const comparison = handlers.get('review:comparison')!
      ipcMain.removeHandler('review:comparison')
      ipcMain.handle('review:comparison', async (...args) => {
        const { worktreePath } = args[1] as { worktreePath: string }
        if (worktreePath.endsWith('nouveau')) await new Promise<void>((resolve) => ipcMain.once('e2e:release-comparison', resolve))
        return comparison(...args)
      })
    })
  })
  await expect.poll(() => app.evaluate(({ ipcMain }) => ipcMain.listenerCount('e2e:release-comparison'))).toBe(1)
  await app.evaluate(({ ipcMain }) => ipcMain.emit('e2e:confirm-write'))
  await app.evaluate(({ ipcMain }) => ipcMain.emit('e2e:release-comparison'))
  await expect(review.getByRole('list', { name: 'Fichiers modifiés' })).toContainText('note.ts')
  await expect(review.locator('.editor.modified')).toContainText('nouveau-changed')
  await app.close()
})

test('un enregistrement tardif de l’ancien worktree garde les onglets et la saisie de la nouvelle revue', async () => {
  const { app, page, review } = await saveInAncienThenSwitch()
  await review.getByRole('button', { name: 'Ouvrir note.ts dans un onglet' }).click()
  await review.getByRole('button', { name: 'Modifier' }).click()
  await review.getByRole('textbox', { name: 'Fichier note.ts' }).focus()
  await page.keyboard.type('// brouillon')
  await app.evaluate(({ ipcMain }) => ipcMain.emit('e2e:confirm-write'))
  await expect(review.getByText('Modifié, non enregistré')).toBeVisible()
  await expect(review.locator('.review-file-editor')).toContainText('// brouillon')
  await expect(review.getByRole('tab', { name: 'note.ts' })).toBeVisible()
  await app.close()
})

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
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
  await expect(review.locator('.editor.modified')).toContainText('// edité')

  await review.getByRole('button', { name: 'Ouvrir tous les fichiers modifiés' }).click()
  await expect(review.getByRole('tab')).toHaveText(['Diff', 'calc.ts', 'zeta.ts'])
  await review.getByRole('tab', { name: 'zeta.ts' }).click()
  await expect(review.locator('.review-file-editor').last()).toContainText('zeta = 2')
  await review.getByRole('button', { name: 'Fermer zeta.ts' }).click()
  await expect(review.getByRole('tab')).toHaveText(['Diff', 'calc.ts'])
  await app.close()
})

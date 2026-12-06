import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
import { electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-checkpoints-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('un point de reprise est enregistré à la fin du tour, puis restauré après confirmation', async () => {
  const repo = join(dir, 'proj')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo }).toString()
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 't')
  git('config', 'user.email', 't@t')
  writeFileSync(join(repo, 'notes.txt'), 'départ\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  writeFileSync(join(repo, 'notes.txt'), 'travail de l’agent\n')

  const app = await _electron.launch(electronOptions(dir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
  }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Claude Code dans proj' }).click()
    await expect(page.getByRole('tab', { name: /Claude Code · proj/ })).toContainText('terminé')
    await expect.poll(() => git('for-each-ref', 'refs/wu/checkpoints').trim()).toMatch(/refs\/wu\/checkpoints\/.+\/000001/)
    writeFileSync(join(repo, 'notes.txt'), 'modifié ensuite\n')

    await page.locator('.terminal-host').first().click()
    await page.keyboard.press('Control+Shift+G')
    const points = page.getByRole('region', { name: 'Points de reprise' })
    await expect(points.getByRole('listitem')).toHaveCount(1)
    await points.getByRole('button', { name: 'Voir le diff' }).click()
    await expect(points.getByLabel('Diff du point de reprise')).toContainText('+travail de l’agent')
    await expect(points.getByText('Aperçu écourté.', { exact: false })).toHaveCount(0)

    writeFileSync(join(repo, 'volumineux.txt'), 'x'.repeat(250_000) + '\n')
    await points.getByRole('button', { name: 'Voir le diff' }).click()
    await expect(points.getByText('Aperçu écourté.', { exact: false })).toBeVisible()
    await expect(points.getByRole('list', { name: 'Fichiers du diff' }).getByRole('listitem'))
      .toHaveText(['notes.txt', 'volumineux.txt'])

    await points.getByRole('button', { name: 'Restaurer…' }).click()
    await expect(points.getByRole('alertdialog').getByRole('alert')).toContainText('changements non sauvés')
    expect(readFileSync(join(repo, 'notes.txt'), 'utf8')).toBe('modifié ensuite\n') // rien avant la confirmation
    writeFileSync(join(repo, 'notes.txt'), 'modifié après l’alerte\n')
    await points.getByRole('button', { name: 'Confirmer la restauration' }).click()
    await expect(points.getByRole('alert')).toContainText('Confirmez à nouveau')
    expect(readFileSync(join(repo, 'notes.txt'), 'utf8')).toBe('modifié après l’alerte\n')
    await points.getByRole('button', { name: 'Restaurer…' }).click()
    await expect(points.getByRole('alertdialog').getByRole('alert')).toContainText('changements non sauvés')
    await points.getByRole('button', { name: 'Confirmer la restauration' }).click()
    await expect(points.getByRole('status')).toContainText('Worktree restauré')
    expect(readFileSync(join(repo, 'notes.txt'), 'utf8')).toBe('travail de l’agent\n')
    expect(git('rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main')
  } finally {
    await app.close()
  }
})

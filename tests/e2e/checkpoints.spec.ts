import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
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

  const bin = join(dir, 'bin')
  const capturing = join(dir, 'capture-en-cours')
  const release = join(dir, 'continuer')
  mkdirSync(bin)
  writeFileSync(join(bin, 'git'), `#!/bin/sh
if [ "$7" = commit-tree ]; then
  touch "$WU_CAPTURE_STARTED"
  while [ ! -f "$WU_CAPTURE_RELEASE" ]; do sleep 0.02; done
fi
exec "$WU_REAL_GIT" "$@"
`, { mode: 0o700 })
  const app = await _electron.launch(electronOptions(dir, {
    PATH: bin + ':' + process.env.PATH,
    WU_REAL_GIT: execFileSync('which', ['git'], { encoding: 'utf8' }).trim(),
    WU_CAPTURE_STARTED: capturing,
    WU_CAPTURE_RELEASE: release,
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
    WU_FAKE_AGENT_SCENARIO: 'working',
  }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Claude Code dans proj' }).click()
    const tab = page.getByRole('tab', { name: /Claude Code · proj/ })
    await expect(tab).toContainText('travaille')
    const [session] = await page.evaluate(() => window.wu.invoke('agents:list', {}))

    await page.locator('.terminal-host').first().click()
    await page.keyboard.press('Control+Shift+G')
    const points = page.getByRole('region', { name: 'Points de reprise' })
    await expect(points.getByText(/^Aucun point/)).toBeVisible()
    await page.evaluate((id) => window.wu.invoke('terminal:write', { id, data: 'oui\r' }), session!.terminalId!)
    await expect.poll(() => page.evaluate(async () => (await window.wu.invoke('agents:list', {}))[0]?.state))
      .toBe('done')
    await expect.poll(() => existsSync(capturing)).toBe(true)
    expect(git('for-each-ref', 'refs/wu/checkpoints').trim()).toBe('')
    writeFileSync(release, '')
    await expect(points.getByRole('listitem')).toHaveCount(1)

    writeFileSync(join(repo, 'notes.txt'), 'modifié ensuite\n')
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

    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: /Atelier/ }).click()
    const next = await page.evaluate((cwd) => window.wu.invoke('agents:start', {
      cwd, agent: 'claude-code', terminalId: crypto.randomUUID(), cols: 80, rows: 24,
    }), repo)
    await page.keyboard.press('Control+Shift+G')
    const picker = points.getByRole('combobox', { name: 'Session' })
    await expect(picker.locator('option')).toHaveCount(2)
    await expect(picker).toHaveValue(session!.id)
    await picker.selectOption(next.id)
    await expect(points.getByText(/^Aucun point/)).toBeVisible()
  } finally {
    writeFileSync(release, '')
    await app.close()
  }
})

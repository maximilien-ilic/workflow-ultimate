import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, test } from '@playwright/test'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-overview-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

test("vue d'ensemble : l'agent en attente en tête, et Ctrl+Shift+J y ramène", async () => {
  for (const name of ['alpha', 'beta']) {
    mkdirSync(join(dir, name))
    execFileSync('git', ['init', '-q', join(dir, name)])
  }
  const app = await _electron.launch({
    args: ['out/main/index.js'],
    env: {
      ...process.env,
      XDG_DATA_HOME: join(dir, 'data'),
      XDG_CONFIG_HOME: join(dir, 'config'),
      WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
      FAKE_AGENT_SCENARIO: 'question',
    },
  })
  const page = await app.firstWindow()
  for (const name of ['alpha', 'beta'])
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), join(dir, name))
  await page.reload()

  await page.getByRole('button', { name: 'Claude Code dans alpha' }).click()
  await expect(page.getByRole('tab', { name: /Claude Code · alpha/ })).toContainText('attend une réponse')
  await page.getByRole('treeitem', { name: 'beta', exact: true }).press('ArrowRight')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Claude Code dans beta' }).click()
  const beta = page.getByRole('tab', { name: /Claude Code · beta/ })
  await expect(beta).toContainText('attend une réponse')

  // On répond à beta (onglet actif) : il termine, alpha reste en attente.
  await page.locator('.terminal-tab:not([hidden]) .terminal-host').click()
  await page.keyboard.type('oui\n')
  await expect(beta).toContainText('terminé')

  await page.keyboard.press('Control+Shift+P')
  const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
  const search = palette.getByRole('combobox')
  await search.fill('codealpha')
  await expect(palette.getByRole('option', { selected: true })).toHaveText('Claude Code · alpha')
  await search.press('Enter')
  await expect(page.getByRole('tab', { name: /Claude Code · alpha/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('textbox', { name: 'Terminal input' })).toBeFocused()

  await page.keyboard.press('Control+Shift+A')
  const overview = page.getByRole('dialog', { name: 'Vue d’ensemble des agents' })
  await expect(overview).toBeVisible()
  const items = overview.getByRole('listitem')
  await expect(items.first()).toContainText('Claude Code · alpha — attend une réponse')
  await expect(items.first()).toContainText('Continuer ?') // aperçu des dernières lignes
  await expect(items.nth(1)).toContainText('terminé')
  await expect(items.first().locator('button [aria-hidden="true"]')).toHaveCSS('color', 'rgb(227, 179, 65)')
  await expect(items.nth(1).locator('button [aria-hidden="true"]')).toHaveCSS('color', 'rgb(63, 185, 80)')
  await expect(beta.locator('[aria-hidden="true"]')).toHaveCSS('color', 'rgb(63, 185, 80)')
  await overview.getByRole('button', { name: /Claude Code · alpha/ }).click()
  const focused = page.locator('.terminal-tab:not([hidden]) .xterm-helper-textarea')
  await expect(focused).toBeFocused()
  await page.keyboard.press('Alt+2')
  await expect(beta).toHaveAttribute('aria-selected', 'true')
  await expect(focused).toBeFocused()
  await page.keyboard.press('Alt+1')
  await expect(focused).toBeFocused()
  await page.keyboard.press('Alt+2')
  await expect(focused).toBeFocused()

  // Depuis beta (terminé), Ctrl+Shift+J ramène à alpha, le seul agent en attente.
  await page.locator('.terminal-tab:not([hidden]) .terminal-host').click()
  await page.keyboard.press('Control+Shift+J')
  await expect(page.getByRole('tab', { name: /Claude Code · alpha/ })).toHaveAttribute('aria-selected', 'true')
  await expect(focused).toBeFocused()
  await page.keyboard.type('oui\n')
  await expect(page.getByRole('tab', { name: /Claude Code · alpha/ })).toContainText('terminé')

  // Fermer le volet d'alpha : il disparaît de la vue d'ensemble, et Ctrl+Shift+J n'y mène plus.
  await page.locator('.terminal-tab:not([hidden]) .terminal-host').click()
  await page.keyboard.press('Control+Shift+W')
  await page.keyboard.press('Control+Shift+A')
  await expect(overview.getByRole('listitem')).toHaveCount(1)
  await expect(overview.getByRole('listitem').first()).toContainText('Claude Code · beta')
  await overview.getByRole('button', { name: 'Fermer' }).click()
  await page.keyboard.press('Control+Shift+P')
  await search.fill('codealpha')
  await expect(palette.getByRole('status')).toHaveText('Aucune commande trouvée.')
  await search.fill('codebeta')
  await expect(palette.getByRole('option', { selected: true })).toHaveText('Claude Code · beta')
  await app.close()
})

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { _electron, expect, type Page } from '@playwright/test'
import axe from 'axe-core'
import { electronOptions, test } from './electron-profile'

const COMPACT = { space: '4px', gap: '10px' }
const COMFORTABLE = { space: '5px', gap: '14px' }
const VIEWS = ['Atelier', 'Diff', 'Tâches', 'Mission', 'Ville', 'Mémoire', 'Thèmes']

const tokens = (page: Page) => page.evaluate(() => {
  const style = getComputedStyle(document.documentElement)
  return { space: style.getPropertyValue('--space').trim(), gap: style.getPropertyValue('--gap').trim() }
})

async function seriousViolations(page: Page) {
  await page.evaluate((source) => (0, eval)(source), axe.source)
  return page.evaluate(async () => {
    const { violations } = await (window as Window & { axe: typeof axe }).axe.run(document)
    return violations
      .filter(({ impact, id }) => impact === 'serious' || impact === 'critical' || id === 'color-contrast')
      .map(({ id }) => id)
  })
}

test('la densité confortable élargit les tokens, se retrouve à la relance et ne crée ni barre ni violation', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  mkdirSync(repo, { recursive: true })
  execFileSync('git', ['init', '-qb', 'main', repo])
  mkdirSync(join(profileDir, 'config', 'workflow-ultimate'), { recursive: true })
  writeFileSync(join(profileDir, 'config', 'workflow-ultimate', 'settings.json'), JSON.stringify({ orcaImport: { seen: true } }))
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('treeitem', { name: 'main', exact: true }).click()
    expect(await tokens(page)).toEqual(COMPACT)

    await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
    const appearance = page.getByRole('region', { name: 'Fond et tuiles' })
    const density = appearance.getByRole('combobox', { name: 'Densité' })
    await expect(density).toHaveValue('compact')
    await density.selectOption('comfortable')
    await expect.poll(() => tokens(page)).toEqual(COMFORTABLE)

    await page.reload()
    await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
    await expect(density).toHaveValue('comfortable')
    expect(await tokens(page)).toEqual(COMFORTABLE)

    await page.keyboard.press('Control+Shift+T')
    for (const view of VIEWS) {
      await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: new RegExp(view) }).click()
      await expect(page.locator('.shell')).toBeVisible()
      const overflow = await page.evaluate(() => {
        const { scrollWidth, clientWidth, scrollHeight, clientHeight } = document.documentElement
        return { sideways: scrollWidth > clientWidth, down: scrollHeight > clientHeight }
      })
      expect(overflow, `défilement du document · ${view}`).toEqual({ sideways: false, down: false })
      expect(await seriousViolations(page), `accessibilité · ${view}`).toEqual([])
    }

    await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
    await density.selectOption('compact')
    await expect.poll(() => tokens(page)).toEqual(COMPACT)
  } finally {
    await app.close()
  }
})

async function ligaturesOff(page: Page) {
  await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Ligatures du terminal' }).uncheck()
  await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: /Atelier/ }).click()
  await expect(page.locator('.terminal-pane')).toHaveAttribute('data-ligatures', 'false')
  await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Ligatures du terminal' }).check()
  await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: /Atelier/ }).click()
}

test('l’interrupteur Ligatures du terminal active les ligatures de chaque volet et se retrouve à la relance', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  mkdirSync(repo, { recursive: true })
  execFileSync('git', ['init', '-qb', 'main', repo])
  mkdirSync(join(profileDir, 'config', 'workflow-ultimate'), { recursive: true })
  writeFileSync(join(profileDir, 'config', 'workflow-ultimate', 'settings.json'), JSON.stringify({ orcaImport: { seen: true } }))
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('treeitem', { name: 'main', exact: true }).click()
    await page.keyboard.press('Control+Shift+T')
    const pane = page.locator('.terminal-pane')
    await expect(pane).toHaveAttribute('data-ligatures', 'false')

    await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
    const ligatures = page.getByRole('region', { name: 'Fond et tuiles' }).getByRole('checkbox', { name: 'Ligatures du terminal' })
    await expect(ligatures).not.toBeChecked()
    await ligatures.check()
    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: /Atelier/ }).click()
    await expect(pane).toHaveAttribute('data-ligatures', 'true')

    await page.keyboard.type('echo "a => b !== c"\n')
    const terminalId = await pane.locator('.terminal-host').getAttribute('data-terminal-id')
    await expect.poll(() => page.evaluate(
      (id) => (window as unknown as { __wuTerminalText: (id: string) => string }).__wuTerminalText(id), terminalId!,
    )).toContain('a => b !== c')
    await ligaturesOff(page)
    // Fermer le volet avec les ligatures actives ne touche pas un terminal déjà détruit.
    await page.keyboard.press('Control+Shift+W')
    await expect(pane).toHaveCount(0)
    expect(errors).toEqual([])
    await page.keyboard.press('Control+Shift+T')
    await expect(pane).toHaveAttribute('data-ligatures', 'true')
    await page.reload()
    await expect(pane).toHaveAttribute('data-ligatures', 'true')
  } finally {
    await app.close()
  }
})

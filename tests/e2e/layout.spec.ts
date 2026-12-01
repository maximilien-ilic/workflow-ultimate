import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { _electron, expect, type Page } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

async function selectProject(page: Page, profileDir: string) {
  const path = join(profileDir, 'projet')
  await mkdir(path, { recursive: true })
  execFileSync('git', ['init', '-qb', 'main', path])
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), path)
  await page.reload()
  await page.getByRole('treeitem', { name: 'main', exact: true }).click()
}

test('restores resized and hidden panels after restarting Electron', async ({ profileDir }) => {
  const configHome = join(profileDir, 'config')
  const launch = () =>
    _electron.launch(electronOptions(profileDir))
  const first = await launch()
  let savedWidth: number
  try {
    const page = await first.firstWindow()
    const left = page.getByRole('complementary', { name: 'Barre latérale' })
    const right = page.getByRole('complementary', { name: 'Contexte' })
    await expect(left).toBeVisible()
    await expect(right).toBeHidden()
    const empty = page.getByRole('region', { name: 'Accueil' })
    await expect(empty.getByRole('button', { name: 'Ajouter un dépôt…' })).toBeEnabled()
    await expect(empty.getByRole('button', { name: 'Scanner un dossier…' })).toBeEnabled()
    await expect(empty.getByRole('button', { name: 'Nouveau terminal' })).toBeDisabled()
    await selectProject(page, profileDir)
    await expect(empty.getByRole('button', { name: 'Nouveau terminal' })).toBeEnabled()
    await expect(right).toBeVisible()
    const recent = empty.getByRole('region', { name: 'Projets récents' })
    await expect(recent.getByRole('button', { name: /projet/ })).toBeVisible()
    await page.keyboard.press('Control+Shift+T')
    await expect(page.getByRole('tab', { name: 'projet', exact: true })).toBeVisible()
    await page.keyboard.press('Control+Shift+P')
    const search = page.getByRole('combobox', { name: 'Rechercher une commande' })
    await search.fill('Ouvrir l’accueil')
    await search.press('Enter')
    await expect(empty).toBeVisible()
    await expect(page.getByRole('tab', { name: 'projet', exact: true })).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('tab', { name: 'projet', exact: true })).toBeVisible()

    const logo = page.getByRole('button', { name: 'Ouvrir l’accueil', exact: true })
    await logo.focus()
    await expect(logo).toHaveCSS('outline-width', '2px')
    await logo.press('Enter')
    const title = empty.getByRole('heading', { name: 'Accueil', exact: true })
    await expect(title).toBeFocused()
    await expect(title).toHaveCSS('outline-style', 'none')
    await page.keyboard.press('Tab')
    await expect(empty.getByRole('button', { name: 'Ouvrir l’Atelier', exact: true })).toBeFocused()
    await expect(empty.getByRole('button', { name: 'Ouvrir l’Atelier', exact: true })).toHaveCSS('outline-width', '2px')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('tab', { name: 'projet', exact: true })).toBeVisible()

    const handle = page.getByRole('separator', { name: 'Barre latérale' })
    const initialWidth = Number(await handle.getAttribute('aria-valuenow'))
    await handle.press('ArrowRight')
    savedWidth = initialWidth + 16
    await expect(handle).toHaveAttribute('aria-valuenow', String(savedWidth))

    const elementPosition = { x: 3, y: 12 }
    await (await first.browserWindow(page)).evaluate((window) => window.focus())
    await handle.hover({ position: elementPosition })
    const bounds = await handle.boundingBox()
    if (!bounds) throw new Error('Poignée introuvable')
    const x = bounds.x + elementPosition.x
    const y = bounds.y + elementPosition.y
    await page.mouse.down()
    await page.mouse.move(x + 30, y, { steps: 3 })
    savedWidth += 30
    await expect(handle).toHaveAttribute('aria-valuenow', String(savedWidth))
    await page.mouse.up()

    await page.keyboard.press('Control+Shift+b')
    await expect(left).toBeHidden()
    await page.keyboard.press('Control+Alt+Shift+b')
    await expect(right).toBeHidden()
    await expect
      .poll(async () =>
        JSON.parse(await readFile(join(configHome, 'workflow-ultimate/settings.json'), 'utf8')),
      )
      .toMatchObject({ layout: { left: { width: savedWidth, visible: false }, right: { visible: false } } })
  } finally {
    await first.close()
  }

  const second = await launch()
  try {
    const page = await second.firstWindow()
    await expect(page.getByRole('button', { name: 'Barre latérale' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await expect(page.getByRole('button', { name: 'Contexte' })).toHaveAttribute('aria-pressed', 'false')
    await page.keyboard.press('Control+Shift+b')
    await expect(page.getByRole('separator', { name: 'Barre latérale' })).toHaveAttribute(
      'aria-valuenow',
      String(savedWidth),
    )
  } finally {
    await second.close()
  }
})

test('masquer un panneau au clavier transfère le focus à son bouton', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await selectProject(page, profileDir)
    for (const { name, shortcut } of [
      { name: 'Barre latérale', shortcut: 'Control+Shift+b' },
      { name: 'Contexte', shortcut: 'Control+Alt+Shift+b' },
    ]) {
      const button = page.getByRole('button', { name, exact: true })
      const separator = page.getByRole('separator', { name })
      await expect(button).toBeEnabled()
      await separator.press(shortcut)
      await expect(separator).toBeHidden()
      await expect(button).toBeFocused()
      await button.press('Enter')
      await expect(separator).toBeVisible()
    }

    const commands = page.getByRole('button', { name: /^Commandes/ })
    await commands.press('Control+Shift+b')
    await expect(page.getByRole('separator', { name: 'Barre latérale' })).toBeHidden()
    await expect(commands).toBeFocused()
  } finally {
    await app.close()
  }
})

import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

test('l’option applique les couleurs KDE et suit leur remplacement à chaud', async ({ profileDir }) => {
  const config = join(profileDir, 'config')
  mkdirSync(config, { recursive: true })
  const globals = join(config, 'kdeglobals')
  const writePalette = (accent: string, foreground = '235,238,245') => {
    writeFileSync(globals + '.new', `[General]
AccentColor=${accent}
[Colors:Window]
BackgroundNormal=24,32,48
ForegroundNormal=${foreground}
`)
    renameSync(globals + '.new', globals)
  }
  writePalette('100,144,210')
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    const themes = page.getByRole('button', { name: 'Thèmes', exact: true })
    await themes.click()
    const follow = page.getByRole('checkbox', { name: 'Suivre le thème KDE' })
    const root = page.locator('html')
    const defaultColors = await root.evaluate((element) => {
      const { backgroundColor, color } = getComputedStyle(element)
      return { backgroundColor, color }
    })
    await follow.focus()
    await follow.press('Space')
    await expect(follow).toBeChecked()
    await expect(root).toHaveCSS('background-color', 'rgb(24, 32, 48)')
    await expect(root).toHaveCSS('color', 'rgb(235, 238, 245)')
    await expect(root).toHaveCSS('accent-color', 'rgb(100, 144, 210)')

    writePalette('228,152,64')
    await expect(root).toHaveCSS('accent-color', 'rgb(228, 152, 64)')
    await page.reload()
    await themes.click()
    await expect(follow).toBeChecked()
    await expect(root).toHaveCSS('accent-color', 'rgb(228, 152, 64)')

    writePalette('100,144,210', '36,44,60')
    await expect(root).toHaveCSS('accent-color', 'rgb(100, 144, 210)')
    await expect(root).toHaveCSS('background-color', defaultColors.backgroundColor)
    await expect(root).toHaveCSS('color', defaultColors.color)

    await follow.uncheck()
    await expect(root).not.toHaveCSS('accent-color', 'rgb(100, 144, 210)')
    await page.keyboard.press('Control+Shift+P')
    const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
    const search = palette.getByRole('combobox')
    await search.fill('Suivre le thème KDE')
    await search.press('Enter')
    await expect(follow).toBeChecked()
  } finally {
    await app.close()
  }
})

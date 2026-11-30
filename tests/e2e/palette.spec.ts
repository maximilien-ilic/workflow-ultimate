import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { _electron, expect, test } from '@playwright/test'

test('opens the palette, runs commands and restores custom shortcuts', async () => {
  const configHome = test.info().outputPath('config')
  const launch = () =>
    _electron.launch({
      args: ['out/main/index.js', `--user-data-dir=${test.info().outputPath('profile')}`],
      env: { ...process.env, XDG_CONFIG_HOME: configHome, XDG_DATA_HOME: test.info().outputPath('data') },
    })
  const first = await launch()
  try {
    const page = await first.firstWindow()
    const previous = page.getByRole('button', { name: 'Barre latérale' })
    await expect(previous).toBeEnabled()
    await previous.focus()
    await page.keyboard.press('Control+Shift+p')
    const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
    const search = palette.getByRole('combobox')
    await expect(search).toBeFocused()
    await expect(search).toHaveAttribute('placeholder', 'Rechercher une commande…')
    await expect(palette).toHaveCSS('margin-block-end', '0px')
    await expect(palette.getByRole('option', { name: /Sélectionner l’onglet/ })).toHaveCount(0)
    await search.fill('Sélectionner l’onglet 9')
    await expect(palette.getByRole('option', { name: /Sélectionner l’onglet 9/ })).toBeVisible()
    await search.fill('Basculer')
    await expect(palette.getByRole('listbox').getByRole('option')).toHaveCount(2)
    await search.press('ArrowDown')
    await expect(palette.getByRole('option', { selected: true })).toContainText('contexte')
    await search.press('Enter')
    await expect(page.getByRole('complementary', { name: 'Contexte' })).toBeHidden()
    await expect(previous).toBeFocused()

    await page.keyboard.press('Control+Shift+p')
    await search.fill('latérale')
    await expect(palette.getByRole('option')).toContainText('Ctrl+Shift+B')
    await palette.getByRole('button', { name: 'Modifier le raccourci' }).click()
    const binding = palette.getByRole('textbox', { name: 'Nouveau raccourci' })
    const save = palette.getByRole('button', { name: 'Enregistrer' })
    await binding.fill('Ctrl+Alt+Shift+B')
    await save.click()
    await expect(palette.getByRole('alert')).toContainText('contexte')
    await binding.fill('Ctrl+J')
    await save.click()
    await expect(palette.getByRole('option')).toContainText('Ctrl+J')
    await search.press('Escape')
    await expect(palette).toBeHidden()
    await expect(previous).toBeFocused()
    await expect
      .poll(async () =>
        JSON.parse(await readFile(join(configHome, 'workflow-ultimate/settings.json'), 'utf8')),
      )
      .toMatchObject({ keybindings: { 'shell.toggle-left': 'Ctrl+J' } })
  } finally {
    await first.close()
  }

  const second = await launch()
  try {
    const page = await second.firstWindow()
    const left = page.getByRole('complementary', { name: 'Barre latérale' })
    await expect(page.getByRole('button', { name: 'Barre latérale' })).toBeEnabled()
    await page.keyboard.press('Control+Shift+b')
    await expect(left).toBeVisible()
    await page.keyboard.press('Control+j')
    await expect(left).toBeHidden()
  } finally {
    await second.close()
  }
})

test('fermer le sélecteur ouvert par la palette rend le focus au bouton Commandes', async () => {
  const app = await _electron.launch({
    args: ['out/main/index.js', `--user-data-dir=${test.info().outputPath('profile')}`],
    env: {
      ...process.env,
      XDG_CONFIG_HOME: test.info().outputPath('config'),
      XDG_DATA_HOME: test.info().outputPath('data'),
    },
  })
  try {
    const page = await app.firstWindow()
    const opener = page.getByRole('button', { name: /^Commandes/ })
    await expect(opener).toBeEnabled()
    // Un raccourci peut être lancé depuis une zone sans contrôle focalisé.
    await expect(page.locator('body')).toBeFocused()
    await page.keyboard.press('Control+Shift+p')
    const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
    const search = palette.getByRole('combobox')
    await search.fill('Changer de projet')
    await search.press('Enter')
    const picker = page.getByRole('dialog', { name: 'Projets et worktrees' })
    await expect(picker.getByRole('combobox')).toBeFocused()
    await picker.getByRole('combobox').press('Escape')
    await expect(picker).toBeHidden()
    await expect(opener).toBeFocused()
  } finally {
    await app.close()
  }
})

import { _electron, expect, test } from '@playwright/test'

test('ouvre l’atelier et affiche Diff et Tâches dans le même espace de travail', async () => {
  const testInfo = test.info()
  const app = await _electron.launch({
    args: ['out/main/index.js', `--user-data-dir=${testInfo.outputPath('profile')}`],
    env: {
      ...process.env,
      XDG_CONFIG_HOME: testInfo.outputPath('config'),
      XDG_DATA_HOME: testInfo.outputPath('data'),
    },
  })

  try {
    const page = await app.firstWindow()
    const spaces = page.getByRole('navigation', { name: 'Espaces de travail' })
    const atelier = spaces.getByRole('button', { name: 'Atelier', exact: true })
    await expect(atelier).toHaveAttribute('aria-current', 'page')
    await expect(atelier).toHaveText('1 Atelier')
    await expect(page.getByRole('navigation', { name: 'Actions de l’atelier' })).toBeVisible()
    await expect(page.getByRole('main')).not.toContainText(/v\d+\.\d+\.\d+ · Electron/)

    await page.keyboard.press('Control+Shift+G')
    await expect(spaces.getByRole('button', { name: 'Diff', exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('main').getByRole('region', { name: 'Diff du worktree' })).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Diff du worktree' })).toHaveCount(0)

    await spaces.getByRole('button', { name: 'Tâches', exact: true }).click()
    await expect(page.getByRole('main').getByRole('region', { name: 'Tableau de tâches' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Diff du worktree' })).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(atelier).toHaveAttribute('aria-current', 'page')

    // La version reste disponible dans le rapport produit par le processus principal.
    await page.keyboard.press('Control+Shift+P')
    await page.getByRole('combobox', { name: 'Rechercher une commande' }).fill('Diagnostic')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Diagnostic' }).getByLabel('Rapport de diagnostic'))
      .toContainText(/Electron.*\d+\.\d+\.\d+/)
  } finally {
    await app.close()
  }
})

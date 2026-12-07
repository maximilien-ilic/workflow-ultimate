// Deux créations rapprochées : la fin du rafraîchissement de la première ne doit pas désarmer la garde de la seconde.
// Les gestionnaires IPC sont remplacés dans le main pour retenir la réponse de création et le rafraîchissement.
import { join } from 'node:path'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

test('la fin du rafraîchissement précédent ne désarme pas la création suivante', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  const firstPath = join(profileDir, 'premier')
  try {
    const page = await app.firstWindow()
    const open = page.getByRole('button', { name: 'Nouveau projet…' })
    await expect(open).toBeVisible()
    await app.evaluate(({ ipcMain }, path) => {
      let holdRefresh = false
      let starts = 0
      ipcMain.removeHandler('projects:create')
      ipcMain.handle('projects:create', () => {
        Object.assign(globalThis, { wuReviewStarts: ++starts })
        if (starts === 1) {
          holdRefresh = true
          return { path }
        }
        return new Promise(() => {})
      })
      ipcMain.removeHandler('projects:list')
      ipcMain.handle('projects:list', () => {
        if (!holdRefresh) return []
        holdRefresh = false
        return new Promise((resolve) => Object.assign(globalThis, { wuReviewRelease: () => resolve([]) }))
      })
    }, firstPath)
    const dialog = page.getByRole('dialog', { name: 'Nouveau projet' })
    for (const name of ['premier', 'suivant']) {
      await open.click()
      await expect(dialog.getByLabel('Dossier parent')).toHaveValue(join(profileDir, 'home', 'orca', 'projects'))
      await dialog.getByLabel('Nom du projet').fill(name)
      await dialog.getByRole('button', { name: 'Créer le projet' }).click()
      if (name === 'premier') {
        await expect(dialog).toBeHidden()
        await expect.poll(() => app.evaluate(() => typeof Reflect.get(globalThis, 'wuReviewRelease'))).toBe('function')
      }
    }
    await expect.poll(() => app.evaluate(() => Reflect.get(globalThis, 'wuReviewStarts'))).toBe(2)
    await expect(dialog.getByRole('button', { name: 'Annuler' })).toBeDisabled()
    await app.evaluate(() => Reflect.get(globalThis, 'wuReviewRelease')())
    await expect.poll(() => page.evaluate(() => localStorage.getItem('wu.workspace-recents'))).toContain(firstPath)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
  } finally {
    await app.close()
  }
})

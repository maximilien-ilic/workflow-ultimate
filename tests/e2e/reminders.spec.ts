import { _electron, expect } from '@playwright/test'
import axe from 'axe-core'
import { DEFAULT_STALL_MINUTES, DEFAULT_WAITING_MINUTES, MAX_REMINDER_MINUTES } from '../../src/shared/reminders'
import { electronOptions, test } from './electron-profile'

test('les rappels sont activés par défaut, réglables, désactivables et conservés', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    const open = async () => {
      await page.getByRole('button', { name: /^Commandes/ }).click()
      const search = page.getByRole('combobox', { name: /commande/i })
      await search.fill('Rappels intelligents')
      await search.press('Enter')
      return page.getByRole('dialog', { name: 'Rappels intelligents' })
    }
    const dialog = await open()
    const waiting = dialog.getByLabel('Agent en attente d’une réponse (minutes)')
    const stall = dialog.getByLabel('Aucune avancée sur les quêtes (minutes)')
    await expect(dialog.getByLabel('Activer les rappels')).toBeChecked()
    await expect(waiting).toHaveValue(String(DEFAULT_WAITING_MINUTES))
    await expect(stall).toHaveValue(String(DEFAULT_STALL_MINUTES))

    const violations = await page.evaluate(async (source) => {
      ;(0, eval)(source)
      const { violations } = await (window as Window & { axe: typeof axe }).axe.run(document.querySelector('dialog[open]')!)
      return violations.filter(({ impact }) => impact === 'serious' || impact === 'critical').map(({ id }) => id)
    }, axe.source)
    expect(violations).toEqual([])
    const scrolls = await dialog.evaluate((element) => element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth)
    expect(scrolls).toBe(false)

    await waiting.fill('3')
    await stall.fill('90')
    await dialog.getByLabel('Activer les rappels').uncheck()
    await dialog.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(dialog).toBeHidden()
    expect(await page.evaluate(() => window.wu.invoke('settings:getReminders', {})))
      .toEqual({ enabled: false, stallMinutes: 90, waitingMinutes: 3 })

    const again = await open()
    await expect(again.getByLabel('Activer les rappels')).not.toBeChecked()
    await expect(again.getByLabel('Agent en attente d’une réponse (minutes)')).toHaveValue('3')
    await again.getByLabel('Aucune avancée sur les quêtes (minutes)').fill(String(MAX_REMINDER_MINUTES + 1))
    await again.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(again).toBeVisible()
    expect(await page.evaluate(() => window.wu.invoke('settings:getReminders', {}))).toMatchObject({ stallMinutes: 90 })
    await again.getByRole('button', { name: 'Fermer' }).click()
    await expect(again).toBeHidden()
  } finally {
    await app.close()
  }
})

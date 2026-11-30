import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

const exec = promisify(execFile)

test('routes a second launch to the existing window', async ({ profileDir }) => {
  // shortcut: le runner Ubuntu de la CI ne peut pas initialiser le sandbox Chromium ; en local, le sandbox
  // reste actif (AGENTS.md). Retirer le flag quand le runner le pourra.
  const noSandbox = process.env['CI'] ? ['--no-sandbox'] : []
  const options = electronOptions(profileDir)
  const app = await _electron.launch(options)

  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('navigation', { name: 'Espaces de travail' })).toBeVisible()
    const window = await app.browserWindow(page)
    const hidden = await window.evaluate(async (win) => {
      if (!win.isVisible()) await new Promise<void>((resolve) => win.once('show', () => resolve()))
      win.hide()
      return !win.isVisible()
    })
    expect(hidden).toBe(true)

    const executable = await app.evaluate(() => process.execPath)
    await exec(executable, [...noSandbox, ...options.args, '--action', 'window.show'], { env: options.env, timeout: 5_000 })
    await expect.poll(() => window.evaluate((win) => win.isVisible())).toBe(true)
    expect(app.windows()).toEqual([page])
  } finally {
    await app.close()
  }
})

test('ouvre la vue d’ensemble des agents au démarrage depuis la CLI', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir, {}, ['--action', 'agents.overview']))
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('dialog', { name: 'Vue d’ensemble des agents' })).toBeVisible()
  } finally {
    await app.close()
  }
})

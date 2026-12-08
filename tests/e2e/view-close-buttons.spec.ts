import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { _electron, expect, type Page } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

const THEMES = ['Lac Rouge, nuit', 'Verre', 'Néon']
const VIEWS = ['Atelier', 'Diff', 'Tâches', 'Mission', 'Ville', 'Mémoire', 'Thèmes']
const WINDOWS = [{ width: 1280, height: 800 }, { width: 1000, height: 600 }]

async function chooseTheme(page: Page, theme: string) {
  const spaces = page.getByRole('navigation', { name: 'Espaces de travail' })
  await spaces.getByRole('button', { name: /Thèmes/ }).click()
  await page.getByRole('button', { name: new RegExp(`^${theme}`) }).click()
}

// Les vues de la barre d'onglets se quittent par un autre onglet : un bouton « Fermer » ne ferait que revenir à l'Atelier (#592).
test('les vues de la barre d’onglets n’ont pas de bouton Fermer', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'init'])
  const config = join(profileDir, 'config', 'workflow-ultimate')
  mkdirSync(config, { recursive: true })
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ orcaImport: { seen: true } }))
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('treeitem').first().click()
    const spaces = page.getByRole('navigation', { name: 'Espaces de travail' })
    for (const { width, height } of WINDOWS) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setSize(size.width, size.height), { width, height })
      for (const theme of THEMES) {
        await chooseTheme(page, theme)
        for (const view of VIEWS) {
          await spaces.getByRole('button', { name: new RegExp(view) }).click()
          await expect(spaces.getByRole('button', { name: new RegExp(view) })).toHaveAttribute('aria-current', 'page')
          await expect(page.getByRole('button', { name: 'Fermer' }), `${view} · ${theme} · ${width}×${height}`).toHaveCount(0)
        }
      }
    }
  } finally {
    await app.close()
  }
})

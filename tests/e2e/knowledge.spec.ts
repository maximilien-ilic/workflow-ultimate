import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, test, type Page } from '@playwright/test'
import { electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wu-e2e-knowledge-'))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function launch(graphifyBin: string) {
  const repo = join(dir, 'projet')
  execFileSync('git', ['init', '-qb', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=t@example.com', 'commit', '--allow-empty', '-qm', 'Initial'])
  const app = await _electron.launch(electronOptions(dir, { WU_GRAPHIFY_BIN: graphifyBin }))
  const page = await app.firstWindow()
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
  return { app, page, repo }
}

async function runCommand(page: Page, name: string) {
  await page.getByRole('button', { name: /^Commandes/ }).click()
  const search = page.getByRole('combobox', { name: /commande/i })
  await search.fill(name)
  await search.press('Enter')
  return page.getByRole('dialog', { name: 'Carte du projet' })
}

test('construit la carte dans le dossier de données, sans toucher au repo', async () => {
  const { app, page, repo } = await launch(resolve('tests/fixtures/fake-graphify'))
  try {
    const dialog = await runCommand(page, 'Construire la carte du projet')
    await expect(dialog.getByRole('status')).toHaveText('Carte construite.')
    const [project] = await page.evaluate(() => window.wu.invoke('projects:list', {}))
    const map = join(dir, 'data/workflow-ultimate/knowledge', project!.id, 'graphify-out')
    expect(readdirSync(map)).toEqual(expect.arrayContaining(['graph.json', 'graph.html', 'GRAPH_REPORT.md']))
    expect(existsSync(join(repo, 'graphify-out'))).toBe(false)
    expect(readdirSync(repo)).toEqual(['.git'])
  } finally {
    await app.close()
  }
})

test('dit clairement que graphify est absent', async () => {
  const { app, page } = await launch(join(dir, 'graphify-absent'))
  try {
    const dialog = await runCommand(page, 'Construire la carte du projet')
    await expect(dialog.getByRole('alert')).toContainText('graphify est introuvable')
    await dialog.getByRole('button', { name: 'Fermer' }).click()
    await expect(dialog).toBeHidden()
  } finally {
    await app.close()
  }
})

test('demande de construire la carte avant de l’ouvrir', async () => {
  const { app, page } = await launch(resolve('tests/fixtures/fake-graphify'))
  try {
    const dialog = await runCommand(page, 'Ouvrir la carte du projet')
    await expect(dialog.getByRole('alert')).toContainText('Construisez d’abord la carte')
  } finally {
    await app.close()
  }
})

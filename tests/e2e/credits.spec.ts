import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
import { electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-credits-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

test("l'accueil affiche le quota Codex et laisse Claude inconnu sans barre d'état fournie", async () => {
  const app = await _electron.launch(electronOptions(dir, { WU_CODEX_BIN: resolve('tests/fixtures/fake-codex-quota') }))
  try {
    const page = await app.firstWindow()
    const credits = page.getByRole('region', { name: 'Crédits' })
    await expect(credits.getByText('Épuisés')).toBeVisible()
    await expect(credits.getByText(/5 h : 100 %/)).toBeVisible()
    await expect(credits.getByText(/Inconnus : Aucune limite reçue/)).toBeVisible()
    // Sans session ouverte, rien à programmer ni à reprendre.
    await expect(page.getByRole('region', { name: 'Prompts programmés' }).getByRole('button', { name: 'Programmer' })).toHaveCount(0)
  } finally {
    await app.close()
  }
})

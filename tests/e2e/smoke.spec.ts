import { mkdtempDisposableSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

test('ouvre l’atelier et affiche Diff et Tâches dans le même espace de travail', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))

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

test('isole les fichiers de l’application du profil utilisateur', async ({ profileDir }) => {
  using outside = mkdtempDisposableSync(join(tmpdir(), 'wu-e2e-outside-'))
  const app = await _electron.launch(electronOptions(profileDir, {
    HOME: outside.path,
    CLAUDE_CONFIG_DIR: outside.path,
    CODEX_HOME: outside.path,
    XDG_CONFIG_HOME: outside.path,
    XDG_DATA_HOME: outside.path,
    XDG_STATE_HOME: outside.path,
    XDG_CACHE_HOME: outside.path,
    XDG_RUNTIME_DIR: outside.path,
    TMPDIR: outside.path,
  }))
  try {
    await app.firstWindow()
    const paths = await app.evaluate(({ app }) => {
      console.warn('journal isolé')
      return {
        profile: app.getPath('userData'),
        home: app.getPath('home'),
        claudeConfig: process.env.CLAUDE_CONFIG_DIR,
        codexHome: process.env.CODEX_HOME,
        config: process.env.XDG_CONFIG_HOME,
        data: process.env.XDG_DATA_HOME,
        state: process.env.XDG_STATE_HOME,
        cache: process.env.XDG_CACHE_HOME,
        runtime: process.env.XDG_RUNTIME_DIR,
        temp: app.getPath('temp'),
      }
    })
    expect(paths).toEqual({
      profile: join(profileDir, 'profile'),
      home: join(profileDir, 'home'),
      claudeConfig: join(profileDir, 'claude'),
      codexHome: join(profileDir, 'codex'),
      config: join(profileDir, 'config'),
      data: join(profileDir, 'data'),
      state: join(profileDir, 'state'),
      cache: join(profileDir, 'cache'),
      runtime: join(profileDir, 'run'),
      temp: join(profileDir, 'tmp'),
    })
    expect(readFileSync(join(profileDir, 'state/workflow-ultimate/logs/main.log'), 'utf8'))
      .toContain('journal isolé')
    expect(readdirSync(join(profileDir, 'run'))).toEqual(
      expect.arrayContaining([expect.stringMatching(/^workflow-ultimate-.*\.sock$/)]),
    )
  } finally {
    await app.close()
  }
  expect(readdirSync(outside.path)).toEqual([])
})

test('retire les clés API et jetons du processus e2e', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir, {
    ANTHROPIC_API_KEY: 'external-anthropic-key',
    GH_TOKEN: 'external-github-token',
  }))
  try {
    await app.firstWindow()
    const credentials = await app.evaluate(() => ({
      anthropic: process.env.ANTHROPIC_API_KEY,
      github: process.env.GH_TOKEN,
    }))
    expect(credentials).toEqual({ anthropic: undefined, github: undefined })
  } finally {
    await app.close()
  }
})

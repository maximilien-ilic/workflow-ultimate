import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { _electron, expect, type Page } from '@playwright/test'
import { effectThemes } from '../../src/shared/effect-themes'
import { electronOptions, test } from './electron-profile'
import axe from 'axe-core'

const exec = promisify(execFile)

const ANIMATION_SETTLE_TIMEOUT_MS = 2_000

// Le fondu d'ouverture d'un espace (opacité 0→1) fausse le contraste mesuré : on audite l'état final (#431).
// Seules les animations finies de la zone auditée comptent : un fond animé en boucle ne se termine jamais.
async function settleAnimations(page: Page, selector?: string) {
  await page.evaluate(async ({ selector, timeout }) => {
    const scope = (selector && document.querySelector(selector)) || document.documentElement
    const finished = scope
      .getAnimations({ subtree: true })
      .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
      .map((animation) => animation.finished.catch(() => undefined))
    const limit = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Des animations finies ne se terminent pas')), timeout))
    await Promise.race([Promise.all(finished), limit])
  }, { selector, timeout: ANIMATION_SETTLE_TIMEOUT_MS })
}

async function audit(page: Page, view: string, selector?: string) {
  await settleAnimations(page, selector)
  await page.evaluate((source) => (0, eval)(source), axe.source)
  const violations = await page.evaluate(async (context) => {
    const { violations } = await (window as Window & { axe: typeof axe }).axe.run(context ?? document)
    return violations
      // Le contraste du texte est un critère WCAG AA même si axe classe la violation sous « serious ».
      .filter(({ impact, id }) => impact === 'serious' || impact === 'critical' || id === 'color-contrast')
      .map(({ id, nodes }) => ({ id, elements: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })) }))
  }, selector)
  expect.soft(violations, view).toEqual([])
}

const channel = (color: string, offset: number) => Number.parseInt(color.slice(offset, offset + 2), 16)
const rgb = (color: string) => `rgb(${channel(color, 1)}, ${channel(color, 3)}, ${channel(color, 5)})`

const themes = [
  { name: 'Lac Rouge, jour', scheme: 'light', raised: 'rgb(251, 233, 237)', waiting: 'rgb(135, 83, 0)' },
  { name: 'Lac Rouge, nuit', scheme: 'dark', raised: 'rgb(45, 24, 37)', waiting: 'rgb(244, 193, 99)' },
  { name: 'Ville de nuit', scheme: 'dark', raised: 'rgb(20, 27, 58)', waiting: 'rgb(240, 195, 106)' },
  { name: 'Sel', scheme: 'light', raised: 'rgb(234, 243, 250)', waiting: 'rgb(125, 82, 0)' },
  { name: 'Crépuscule', scheme: 'dark', raised: 'rgb(46, 29, 64)', waiting: 'rgb(242, 196, 110)' },
  ...effectThemes.map(({ name, scheme, colors }) => ({ name, scheme, raised: rgb(colors.raised), waiting: rgb(colors.warn) })),
]

for (const theme of themes) {
  test(`les vues Electron respectent les règles d’accessibilité en thème ${theme.name}`, async ({ profileDir }) => {
    const repo = join(profileDir, 'projet')
    const config = join(profileDir, 'config')
    const orca = join(config, 'orca/profiles/test')
    mkdirSync(repo, { recursive: true })
    mkdirSync(orca, { recursive: true })
    mkdirSync(join(config, 'workflow-ultimate'), { recursive: true })
    writeFileSync(join(config, 'workflow-ultimate/settings.json'), JSON.stringify({ orcaImport: { seen: true } }))
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
    git('init', '-qb', 'main')
    writeFileSync(join(repo, 'exemple.txt'), 'ancienne ligne\n')
    git('add', 'exemple.txt')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'base')
    writeFileSync(join(repo, 'exemple.txt'), 'nouvelle ligne\n')
    using source = new DatabaseSync(join(orca, 'profile-state.db'))
    source.exec('CREATE TABLE profile_state_documents (domain TEXT PRIMARY KEY, payload TEXT)')
    source.prepare('INSERT INTO profile_state_documents VALUES (?, ?)').run(
      'repos', JSON.stringify([{ path: repo, id: 'audit', kind: 'git' }]),
    )

    const options = electronOptions(profileDir, {
      WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
      WU_FAKE_AGENT_SCENARIO: 'question',
    })
    const app = await _electron.launch(options)
    try {
      const page = await app.firstWindow()
      const project = await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
      await page.reload()
      await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
      await page.getByRole('region', { name: 'Choisir un thème' })
        .getByRole('button', { name: theme.name, exact: true }).click()
      await expect(page.locator('html')).toHaveCSS('color-scheme', theme.scheme)
      await audit(page, 'Thèmes', '.theme-workspace')
      await page.keyboard.press('Escape')
      await page.getByRole('treeitem', { name: 'main', exact: true }).click()
      await expect(page.getByRole('region', { name: 'Pull request' })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Accueil', exact: true })).toBeVisible()
      await audit(page, 'Accueil, barre latérale et panneau de contexte')
      await page.getByRole('button', { name: 'Claude Code dans projet' }).click()
      const agentTab = page.getByRole('tab', { name: 'Claude Code · projet (attend une réponse)', exact: true })
      const stateLabel = agentTab.getByText('(attend une réponse)', { exact: true })
      await expect(stateLabel).toBeVisible()
      await expect.soft(stateLabel).toHaveCSS('clip-path', 'none')
      await expect.soft(agentTab).toHaveCSS('background-color', theme.raised)
      await expect(agentTab.locator('.agent-state-icon')).toHaveCSS('color', theme.waiting)
      const agentHeader = page.locator('.terminal-pane').getByRole('region', { name: 'Agent Claude Code' })
      const portrait = await agentHeader.locator('img').getAttribute('src')
      await expect(agentHeader.locator('img')).toBeVisible()
      await expect(agentTab.locator('img')).toHaveAttribute('src', portrait!)
      await expect(page.getByRole('region', { name: 'Agents de l’atelier' }).locator('img')).toHaveAttribute('src', portrait!)
      await expect(agentHeader.getByText('main', { exact: true })).toBeVisible()
      await expect(page.getByRole('list', { name: 'Compteurs d’agents' }).getByRole('listitem')).toHaveText(['1 attend'])
      await audit(page, 'Onglets, agent et terminal')

      async function checkDialog(name: string, open: () => Promise<void>, ready?: () => Promise<unknown>) {
        await open()
        const dialog = page.getByRole('dialog', { name, exact: true })
        await expect(dialog).toBeVisible()
        await ready?.()
        await audit(page, name, 'dialog[open]')
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
      }

      async function checkWorkspace(name: string, open: () => Promise<void>, ready: () => Promise<void>) {
        await open()
        const workspace = page.getByRole('region', { name, exact: true })
        await expect(workspace).toBeVisible()
        await ready()
        await audit(page, name, 'main')
        await page.keyboard.press('Escape')
        await expect(workspace).toBeHidden()
      }

      const press = (key: string) => () => page.keyboard.press(key)
      const command = (label: string) => async () => {
        await page.getByRole('button', { name: /^Commandes/ }).click()
        const search = page.getByRole('combobox', { name: 'Rechercher une commande' })
        await search.fill(label)
        await search.press('Enter')
      }

      await checkDialog('Palette de commandes', press('Control+Shift+P'))
      await checkDialog('Projets et worktrees', press('Control+Shift+O'))
      await checkDialog('Vue d’ensemble des agents', press('Control+Shift+A'), async () => {
        const agent = page.getByRole('button', { name: 'Répondre à Claude Code · projet', exact: true })
        await expect(agent).toBeVisible()
        await expect(page.getByRole('dialog', { name: 'Vue d’ensemble des agents' }).locator('.agent-state-icon')).toHaveCSS('color', theme.waiting)
      })
      await checkWorkspace('Diff du worktree', press('Control+Shift+G'), async () => {
        await expect(page.getByRole('textbox', { name: 'Commentaire', exact: true })).toBeVisible()
        await audit(page, 'Diff côte à côte', 'main')
        await page.getByRole('button', { name: 'En ligne', exact: true }).click()
      })
      await page.evaluate((projectId) => window.wu.invoke('tasks:create', { projectId, title: 'Relire le diff', body: '' }), project.id)
      await checkWorkspace('Tableau de tâches', press('Control+Shift+K'), () =>
        expect(page.getByText('Relire le diff', { exact: true })).toBeVisible())
      const spaces = page.getByRole('navigation', { name: 'Espaces de travail' })
      mkdirSync(join(repo, 'docs'))
      writeFileSync(join(repo, 'docs', 'MISSION.md'), '## Vision\nUn atelier clair.\n\n## Anti-vision\nUne usine à gaz.\n\n## Mission\nLa v1.\n\n## Boss\nJalon absent\n')
      await spaces.getByRole('button', { name: /Mission/ }).click()
      await expect(page.getByRole('region', { name: 'Mission du projet' }).getByText('Un atelier clair.')).toBeVisible()
      await audit(page, 'Mission du projet', 'main')
      await spaces.getByRole('button', { name: /Atelier/ }).click()
      await page.getByRole('button', { name: 'Plus d’actions pour projet' }).click()
      await audit(page, 'Menu du projet')
      await checkDialog('Retirer le projet projet', () =>
        page.getByRole('button', { name: 'Retirer projet', exact: true }).click())
      await checkDialog('Diagnostic', command('Diagnostic'), () =>
        expect(page.getByRole('button', { name: 'Copier le rapport' })).toBeEnabled())
      await checkDialog('Importer depuis Orca', command('Réimporter depuis Orca'), () =>
        expect(page.getByRole('checkbox', { name: 'projet', exact: true })).toBeVisible())

      const executable = await app.evaluate(() => process.execPath)
      const [launcher] = await Promise.all([
        app.waitForEvent('window'),
        // shortcut: le runner Ubuntu de la CI ne peut pas initialiser le sandbox Chromium.
        exec(executable, [...(process.env.CI ? ['--no-sandbox'] : []), ...options.args, '--action', 'agents.quick-launch'], {
          env: options.env, timeout: 5_000,
        }),
      ])
      await expect(launcher.getByRole('textbox', { name: 'Prompt' })).toBeVisible()
      await expect(launcher.locator('html')).toHaveCSS('color-scheme', theme.scheme)
      await audit(launcher, 'Lanceur rapide')
    } finally {
      await app.close()
    }
  })
}

test('l’audit attend les animations finies de la zone auditée et ignore ses animations infinies', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('navigation', { name: 'Espaces de travail' })).toBeVisible()
    await page.evaluate(() => {
      const zone = document.querySelector('main')!
      zone.animate({ opacity: [1, 1] }, { duration: 1_000, iterations: Infinity })
      const finite = zone.firstElementChild!.animate({ opacity: [0, 1] }, 400)
      const state = window as unknown as { finiteAnimationEnded: boolean }
      state.finiteAnimationEnded = false
      void finite.finished.then(() => { state.finiteAnimationEnded = true })
    })
    await audit(page, 'Zone avec une animation infinie', 'main')
    expect(await page.evaluate(() => (window as unknown as { finiteAnimationEnded: boolean }).finiteAnimationEnded)).toBe(true)
  } finally {
    await app.close()
  }
})

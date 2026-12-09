import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, expect, type Page } from '@playwright/test'
import axe from 'axe-core'
import { electronOptions, test } from './electron-profile'

const FOCUS_SHORTCUT = 'Control+Shift+M'

async function openProject(page: Page, profileDir: string) {
  const path = join(profileDir, 'projet')
  mkdirSync(path, { recursive: true })
  execFileSync('git', ['init', '-qb', 'main', path])
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), path)
  await page.reload()
  await page.getByRole('treeitem', { name: 'main', exact: true }).click()
}

test('le mode Focus masque tout sauf le terminal actif et se quitte au clavier', async ({ profileDir }) => {
  mkdirSync(join(profileDir, 'config', 'workflow-ultimate'), { recursive: true })
  writeFileSync(join(profileDir, 'config', 'workflow-ultimate', 'settings.json'), JSON.stringify({ orcaImport: { seen: true } }))
  const app = await _electron.launch(electronOptions(profileDir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'), WU_FAKE_AGENT_SCENARIO: 'question',
  }))
  try {
    const page = await app.firstWindow()
    await openProject(page, profileDir)
    await page.getByRole('button', { name: 'Claude Code dans projet' }).click()
    const agentTab = page.getByRole('tab', { name: /Claude Code · projet/ })
    await expect(agentTab).toContainText('attend une réponse')
    await page.keyboard.press('Control+Shift+D')
    await expect(page.locator('.terminal-pane')).toHaveCount(2)

    const hidden = [
      page.getByRole('navigation', { name: 'Espaces de travail' }),
      page.getByRole('navigation', { name: 'Actions de l’atelier' }),
      page.getByRole('complementary', { name: 'Barre latérale' }),
      page.getByRole('tablist', { name: 'Onglets de terminaux' }),
    ]
    for (const area of hidden) await expect(area).toBeVisible()

    await page.keyboard.press(FOCUS_SHORTCUT)
    const active = page.locator('.terminal-pane[data-active="true"]')
    await expect(active).toBeVisible()
    await expect(page.locator('.terminal-pane:visible')).toHaveCount(1)
    for (const area of hidden) await expect(area).toBeHidden()
    await expect(active.locator('.xterm-helper-textarea')).toBeFocused()

    // La palette reste disponible depuis le mode Focus.
    await page.keyboard.press('Control+Shift+P')
    const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
    await expect(palette).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(palette).toBeHidden()
    await expect(page.locator('.shell[data-focus-mode]')).toBeVisible()

    // Pas de barre de défilement ajoutée par le mode.
    const overflow = await page.locator('.shell').evaluate((shell) =>
      [shell, ...shell.querySelectorAll('.shell-panes, .shell-center, .atelier-workspace, .terminal-area, .terminal-tab')]
        .filter((el) => el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth).map((el) => el.className))
    expect(overflow).toEqual([])

    await page.evaluate((source) => (0, eval)(source), axe.source)
    const violations = await page.evaluate(async () => {
      const { violations } = await (window as Window & { axe: typeof axe }).axe.run(document)
      return violations.filter(({ impact, id }) => impact === 'serious' || impact === 'critical' || id === 'color-contrast').map(({ id }) => id)
    })
    expect(violations).toEqual([])

    // Le même raccourci quitte le mode, depuis le terminal.
    await page.keyboard.press(FOCUS_SHORTCUT)
    for (const area of hidden) await expect(area).toBeVisible()
    await expect(page.locator('.terminal-pane:visible')).toHaveCount(2)

    // Un bouton visible quitte le mode à la souris et rend le focus au terminal.
    await page.keyboard.press(FOCUS_SHORTCUT)
    await expect(hidden[0]).toBeHidden()
    const exit = page.getByRole('button', { name: 'Quitter le mode Focus' })
    await exit.click()
    for (const area of hidden) await expect(area).toBeVisible()
    await expect(exit).toBeHidden()
    await expect(page.locator('.terminal-pane[data-active="true"] .xterm-helper-textarea')).toBeFocused()
    await expect(page.getByRole('button', { name: 'Quitter le mode Focus' })).toHaveCount(0)

    // Ctrl+Shift+Z (rétablir) dans un champ de texte ne touche pas au mode.
    await page.keyboard.press('Control+Alt+Shift+K')
    const composer = page.getByRole('dialog', { name: 'Composer un prompt' })
    await expect(composer).toBeVisible()
    await composer.getByRole('textbox').first().fill('texte')
    await page.keyboard.press('Control+Z')
    await page.keyboard.press('Control+Shift+Z')
    await expect(composer).toBeVisible()
    await expect(hidden[0]).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(composer).toBeHidden()

    // Échap quitte le mode hors du terminal ; dans le terminal il reste pour l'agent.
    await page.keyboard.press(FOCUS_SHORTCUT)
    await expect(hidden[0]).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(hidden[0]).toBeHidden()
    await page.evaluate(() => (document.activeElement as HTMLElement).blur())
    await page.keyboard.press('Escape')
    await expect(hidden[0]).toBeVisible()

    // Aller dans un autre espace quitte le mode.
    await page.keyboard.press(FOCUS_SHORTCUT)
    await expect(hidden[0]).toBeHidden()
    await page.keyboard.press('Control+Shift+G')
    await expect(page.getByRole('region', { name: 'Diff du worktree' })).toBeVisible()
    await expect(page.locator('.shell[data-focus-mode]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(hidden[0]).toBeVisible()
  } finally {
    await app.close()
  }
})

test('le raccourci du mode Focus se règle et le main accepte la quête', async ({ profileDir }) => {
  mkdirSync(join(profileDir, 'config', 'workflow-ultimate'), { recursive: true })
  writeFileSync(join(profileDir, 'config', 'workflow-ultimate', 'settings.json'),
    JSON.stringify({ orcaImport: { seen: true }, keybindings: { 'shell.focus-mode': 'Ctrl+Alt+Shift+Z' } }))
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await openProject(page, profileDir)
    await page.keyboard.press('Control+Shift+T')
    const bar = page.getByRole('navigation', { name: 'Espaces de travail' })
    await expect(page.locator('.terminal-pane')).toBeVisible()
    await page.keyboard.press(FOCUS_SHORTCUT)
    await expect(bar).toBeVisible()
    await page.keyboard.press('Control+Alt+Shift+Z')
    await expect(bar).toBeHidden()
    await expect(page.evaluate(() => window.wu.invoke('shell:focusQuest', { terminalId: null }))).resolves.toBeNull()
    await expect(page.evaluate(() => window.wu.invoke('shell:focusQuest', { terminalId: 'pas-un-uuid' }))).rejects.toThrow()
  } finally {
    await app.close()
  }
})

test('le mode Focus masque la proposition de gabarit ouverte et la retrouve à la sortie', async ({ profileDir }) => {
  mkdirSync(join(profileDir, 'config', 'workflow-ultimate'), { recursive: true })
  writeFileSync(join(profileDir, 'config', 'workflow-ultimate', 'settings.json'), JSON.stringify({ orcaImport: { seen: true } }))
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    const repo = join(profileDir, 'projet')
    mkdirSync(repo, { recursive: true })
    execFileSync('git', ['init', '-qb', 'main', repo])
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'init'])
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('treeitem', { name: 'main', exact: true }).click()
    await page.keyboard.press('Control+Shift+T')
    await expect(page.locator('.terminal-pane')).toBeVisible()

    await page.keyboard.press('Control+Shift+P')
    const search = page.getByRole('combobox', { name: 'Rechercher une commande' })
    await search.fill('Proposer le gabarit du projet')
    await search.press('Enter')
    const template = page.getByRole('region', { name: 'Gabarit du projet' })
    const createBranch = template.getByRole('button', { name: 'Créer la branche' })
    await expect(createBranch).toBeVisible()

    await page.keyboard.press(FOCUS_SHORTCUT)
    await expect(page.locator('.shell[data-focus-mode]')).toBeVisible()
    await expect(template).toBeHidden()
    await expect(createBranch).toBeHidden()
    // La palette reste accessible en mode Focus.
    await page.keyboard.press('Control+Shift+P')
    await expect(page.getByRole('dialog', { name: 'Palette de commandes' })).toBeVisible()
    await page.keyboard.press('Escape')

    await page.keyboard.press(FOCUS_SHORTCUT)
    await expect(template).toBeVisible()
    await expect(createBranch).toBeVisible()
  } finally {
    await app.close()
  }
})

function initRepo(path: string) {
  mkdirSync(path, { recursive: true })
  execFileSync('git', ['init', '-qb', 'main', path])
  execFileSync('git', ['-C', path, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'init'])
}

const proposedProjects = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem('wu.template-proposed') ?? '[]') as string[]).length)

const AUTOMATIC_PROPOSAL_SETTLE_MS = 1_000
const SEEN_SETTINGS = JSON.stringify({ orcaImport: { seen: true } })

async function launchWithProject(profileDir: string, name: string) {
  mkdirSync(join(profileDir, 'config', 'workflow-ultimate'), { recursive: true })
  writeFileSync(join(profileDir, 'config', 'workflow-ultimate', 'settings.json'), SEEN_SETTINGS)
  const repo = join(profileDir, name)
  initRepo(repo)
  const app = await _electron.launch(electronOptions(profileDir))
  const page = await app.firstWindow()
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  return { app, page }
}

test('« Proposer le gabarit » sort du mode Focus pour montrer la proposition', async ({ profileDir }) => {
  const { app, page } = await launchWithProject(profileDir, 'premier')
  try {
    await page.getByRole('treeitem', { name: 'main', exact: true }).click()
    const template = page.getByRole('region', { name: 'Gabarit du projet' })
    await template.getByRole('button', { name: 'Plus tard' }).click()
    await page.keyboard.press('Control+Shift+T')
    await expect(page.locator('.terminal-pane')).toBeVisible()
    const bar = page.getByRole('navigation', { name: 'Espaces de travail' })

    await page.keyboard.press(FOCUS_SHORTCUT)
    await expect(bar).toBeHidden()
    await page.keyboard.press('Control+Shift+P')
    const search = page.getByRole('combobox', { name: 'Rechercher une commande' })
    await search.fill('Proposer le gabarit du projet')
    await search.press('Enter')
    await expect(bar).toBeVisible()
    await expect(template).toBeVisible()
  } finally {
    await app.close()
  }
})

test('une proposition automatique arrivée en mode Focus n’est marquée qu’une fois affichée', async ({ profileDir }) => {
  const { app, page } = await launchWithProject(profileDir, 'premier')
  try {
    const second = join(profileDir, 'second')
    initRepo(second)
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), second)
    await page.reload()
    const branches = page.getByRole('treeitem', { name: 'main', exact: true })
    await branches.first().click()
    await page.keyboard.press('Control+Shift+T')
    await expect(page.locator('.terminal-pane')).toBeVisible()
    await page.keyboard.press(FOCUS_SHORTCUT)
    await expect(page.getByRole('navigation', { name: 'Espaces de travail' })).toBeHidden()
    // Sélection d'un projet pendant le mode Focus : la section reste masquée, donc rien n'est marqué.
    const before = await proposedProjects(page)
    // getByRole ignore les éléments masqués : on vise l'arbre par son sélecteur.
    await page.locator('[role="treeitem"][aria-level="2"]').last().evaluate((item) => (item as HTMLElement).click())
    const template = page.getByRole('region', { name: 'Gabarit du projet' })
    await expect(template).toBeHidden()
    // shortcut: attente fixe, la proposition n'a aucun signal visible tant que la section est masquée ; à remplacer si un signal existe.
    await page.waitForTimeout(AUTOMATIC_PROPOSAL_SETTLE_MS)
    expect(await proposedProjects(page)).toBe(before)
    await page.keyboard.press(FOCUS_SHORTCUT)
    await expect(template).toBeVisible()
    await expect.poll(() => proposedProjects(page)).toBe(before + 1)
  } finally {
    await app.close()
  }
})

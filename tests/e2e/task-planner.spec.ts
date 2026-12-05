import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect, test, type Locator, type Page } from '@playwright/test'
import { electronOptions } from './electron-profile'

const PLAN = [
  { title: 'Écrire le schéma', description: 'Zod.', size: 'small' },
  { title: 'Brancher l’agent', description: 'Via le lanceur.', size: 'large' },
]
let dir: string
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wu-e2e-planner-'))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

// L'agent simulé imprime la sortie donnée, comme `claude --print` le ferait.
async function launchBoard(agentOutput: string, delaySeconds = 0) {
  const repo = join(dir, 'projet')
  const agent = join(dir, 'agent')
  execFileSync('git', ['init', '-qb', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=t@example.com', 'commit', '--allow-empty', '-qm', 'Initial'])
  writeFileSync(agent, `#!/bin/sh\nsleep ${delaySeconds}\ncat <<'EOF'\n${agentOutput}\nEOF\n`, { mode: 0o700 })
  const app = await _electron.launch(electronOptions(dir, { WU_CLAUDE_BIN: agent }))
  const page = await app.firstWindow()
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
  await page.keyboard.press('Control+Shift+K')
  return { app, page, board: page.getByRole('region', { name: 'Tableau de tâches' }) }
}

async function planGoal(page: Page) {
  const planner = page.getByRole('region', { name: 'Découper un objectif' })
  await page.getByRole('button', { name: 'Découper un objectif' }).click()
  await planner.getByRole('textbox', { name: 'Objectif' }).fill('Ajouter le planificateur')
  await planner.getByRole('button', { name: 'Découper', exact: true }).click()
  return planner
}

test('affiche le plan, laisse l’éditer et ne l’ajoute à « À faire » qu’après validation', async () => {
  const { app, page, board } = await launchBoard(`Voici :\n${JSON.stringify(PLAN)}`)
  try {
    const todo = board.getByRole('region', { name: 'À faire' })
    const planner = await planGoal(page)
    await expect(planner.getByRole('textbox', { name: 'Titre de la tâche proposée 2' })).toHaveValue('Brancher l’agent')
    await expect(todo.getByText('Écrire le schéma')).toHaveCount(0)
    await planner.getByRole('button', { name: 'Retirer « Brancher l’agent »' }).click()
    await planner.getByRole('textbox', { name: 'Titre de la tâche proposée 1' }).fill('Écrire le schéma Zod')
    await planner.getByRole('button', { name: /Ajouter à « À faire » \(1\)/ }).click()
    await expect(todo.getByText('Écrire le schéma Zod')).toBeVisible()
    await expect(todo.getByText('Brancher l’agent')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('refuse une sortie invalide avec un message clair et n’ajoute rien', async () => {
  const { app, page, board } = await launchBoard('Je ne peux pas.')
  try {
    const planner = await planGoal(page)
    await expect(planner.getByRole('alert')).toContainText('Plan invalide')
    await expect(board.getByRole('region', { name: 'À faire' }).getByRole('listitem')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

// Le focus suit le parcours au clavier : on active chaque bouton avec Entrée, sans souris.
async function pressEnterOn(button: Locator) {
  await button.focus()
  await button.page().keyboard.press('Enter')
}

test('garde le focus clavier : premier titre après la proposition, « Découper un objectif » après la validation', async () => {
  const { app, page, board } = await launchBoard(JSON.stringify(PLAN))
  try {
    const open = page.getByRole('button', { name: 'Découper un objectif' })
    await pressEnterOn(open)
    const planner = page.getByRole('region', { name: 'Découper un objectif' })
    await planner.getByRole('textbox', { name: 'Objectif' }).fill('Ajouter le planificateur')
    await pressEnterOn(planner.getByRole('button', { name: 'Découper', exact: true }))
    await expect(planner.getByRole('textbox', { name: 'Titre de la tâche proposée 1' })).toBeFocused()
    await pressEnterOn(planner.getByRole('button', { name: /Ajouter à « À faire »/ }))
    await expect(board.getByRole('region', { name: 'À faire' }).getByText('Écrire le schéma')).toBeVisible()
    await expect(open).toBeFocused()
  } finally {
    await app.close()
  }
})

test('rend le focus à « Découper un objectif » après l’annulation et l’abandon au clavier', async () => {
  const { app, page } = await launchBoard(JSON.stringify(PLAN))
  try {
    const open = page.getByRole('button', { name: 'Découper un objectif' })
    const planner = page.getByRole('region', { name: 'Découper un objectif' })
    await pressEnterOn(open)
    await pressEnterOn(planner.getByRole('button', { name: 'Annuler' }))
    await expect(open).toBeFocused()
    await pressEnterOn(open)
    await planner.getByRole('textbox', { name: 'Objectif' }).fill('Ajouter le planificateur')
    await pressEnterOn(planner.getByRole('button', { name: 'Découper', exact: true }))
    await expect(planner.getByRole('textbox', { name: 'Titre de la tâche proposée 1' })).toBeFocused()
    await pressEnterOn(planner.getByRole('button', { name: 'Abandonner' }))
    await expect(open).toBeFocused()
  } finally {
    await app.close()
  }
})

test('une réponse tardive ne reprend pas un focus déplacé ailleurs', async () => {
  const { app, page } = await launchBoard(JSON.stringify(PLAN), 1)
  try {
    await pressEnterOn(page.getByRole('button', { name: 'Découper un objectif' }))
    const planner = page.getByRole('region', { name: 'Découper un objectif' })
    await planner.getByRole('textbox', { name: 'Objectif' }).fill('Ajouter le planificateur')
    await pressEnterOn(planner.getByRole('button', { name: 'Découper', exact: true }))
    const elsewhere = page.getByRole('button', { name: 'Thèmes' })
    await elsewhere.focus()
    await expect(elsewhere).toBeFocused()
    await expect(planner.getByRole('textbox', { name: 'Titre de la tâche proposée 1' })).toBeVisible()
    await expect(elsewhere).toBeFocused()
  } finally {
    await app.close()
  }
})

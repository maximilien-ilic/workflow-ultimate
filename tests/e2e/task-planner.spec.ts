import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect, test, type Page } from '@playwright/test'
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
async function launchBoard(agentOutput: string) {
  const repo = join(dir, 'projet')
  const agent = join(dir, 'agent')
  execFileSync('git', ['init', '-qb', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=t@example.com', 'commit', '--allow-empty', '-qm', 'Initial'])
  writeFileSync(agent, `#!/bin/sh\ncat <<'EOF'\n${agentOutput}\nEOF\n`, { mode: 0o700 })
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

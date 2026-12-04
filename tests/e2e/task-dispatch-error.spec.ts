import { execFileSync } from 'node:child_process'
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

test('le Kanban affiche un envoi échoué pendant sa fermeture et efface l’erreur après réessai', async ({ profileDir }) => {
  const config = join(profileDir, 'config')
  const workspaces = join(profileDir, 'worktrees')
  const repo = join(profileDir, 'projet')
  mkdirSync(join(config, 'workflow-ultimate'), { recursive: true })
  writeFileSync(workspaces, 'empêche la création du worktree')
  writeFileSync(join(config, 'workflow-ultimate/settings.json'), JSON.stringify({
    orcaImport: { seen: true, workspaces },
  }))
  execFileSync('git', ['init', '-qb', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init', '--allow-empty'])
  const app = await _electron.launch(electronOptions(profileDir, {
    WU_CODEX_BIN: resolve('tests/fixtures/fake-agent'), WU_FAKE_AGENT_SCENARIO: 'question',
  }))

  try {
    const page = await app.firstWindow()
    const { id: projectId } = await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    const [task] = await page.evaluate((projectId) =>
      window.wu.invoke('tasks:create', { projectId, title: 'Tâche à relancer', body: '' }),
    projectId)
    await page.reload()
    await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
    await page.evaluate(({ id, projectId }) => window.wu.invoke('tasks:dispatch', { id, projectId, agent: 'codex' }), {
      id: task!.id, projectId,
    })
    await expect.poll(() => page.evaluate((projectId) => window.wu.invoke('tasks:dispatchFailures', { projectId }), projectId))
      .toEqual([{ id: task!.id, message: expect.stringContaining('ENOTDIR') }])

    await page.keyboard.press('Control+Shift+K')
    const board = page.getByRole('region', { name: 'Tableau de tâches' })
    const failures = board.getByRole('list', { name: 'Échecs d’envoi' })
    await expect(failures).toContainText('Tâche à relancer')
    unlinkSync(workspaces)
    await board.getByRole('button', { name: 'Envoyer à un agent' }).click()
    await board.getByRole('combobox', { name: 'Agent' }).selectOption('codex')
    await board.getByRole('button', { name: 'Envoyer', exact: true }).click()
    await expect(board.getByRole('region', { name: 'En cours' })).toContainText('Tâche à relancer')
    await expect(failures).toHaveCount(0)
  } finally {
    await app.close()
  }
})

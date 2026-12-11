import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

test('démarre un worker, lit sa sortie, l’arrête puis le relance dans le même worktree', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  const config = join(profileDir, 'config', 'workflow-ultimate')
  mkdirSync(config, { recursive: true })
  writeFileSync(join(config, 'settings.json'), JSON.stringify({
    orcaImport: { seen: true, workspaces: join(profileDir, 'worktrees') },
  }))
  execFileSync('git', ['init', '-qb', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init', '--allow-empty'])
  // Le faux agent lit le prompt puis travaille jusqu'à la prochaine ligne reçue dans son terminal.
  const agent = resolve('tests/fixtures/fake-agent')
  const app = await _electron.launch(electronOptions(profileDir, {
    WU_CLAUDE_BIN: agent, WU_CODEX_BIN: agent, WU_FAKE_AGENT_SCENARIO: 'working',
    WU_FAKE_AGENT_PROMPT: join(profileDir, 'prompt'),
  }))
  try {
    const page = await app.firstWindow()
    const { id: projectId } = await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.evaluate((projectId) => window.wu.invoke('tasks:create', { projectId, title: 'Superviser', body: '' }), projectId)
    await page.reload()
    await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
    await page.keyboard.press('Control+Shift+K')
    const board = page.getByRole('region', { name: 'Tableau de tâches' })
    await board.getByRole('button', { name: 'Démarrer un worker' }).click()
    await board.getByRole('button', { name: 'Démarrer', exact: true }).click()

    const panel = board.getByRole('region', { name: 'Workers' })
    const workers = () => page.evaluate((projectId) => window.wu.invoke('workers:list', { projectId }), projectId)
    await expect(panel.getByText('Essai 1 : en cours')).toBeVisible()
    await panel.getByRole('button', { name: 'Lire la sortie' }).click()
    await expect(panel.getByLabel('Sortie de l’essai')).toContainText('Travail en cours')

    await panel.getByRole('button', { name: 'Arrêter le worker' }).click()
    await expect(panel.getByText('Essai 1 : arrêté')).toBeVisible()
    await panel.getByRole('button', { name: 'Relancer le worker' }).click()
    await expect(panel.getByText('Essai 2 : en cours')).toBeVisible()
    const [worker] = await workers()
    const [first, second] = worker!.attempts
    // Claude Code reprend sa conversation : même session, même worktree, premier essai gardé.
    expect(second!.sessionId).toBe(first!.sessionId)
    expect(worker!.worktreePath).toContain(join('worktrees', 'projet'))
    expect(await page.evaluate((attemptId) => window.wu.invoke('workers:output', { attemptId }), first!.id))
      .toContain('Travail en cours')

    const session = async () => (await page.evaluate(() => window.wu.invoke('agents:list', {})))[0]!
    await expect.poll(async () => (await session()).state).toBe('working')
    const terminalId = (await session()).terminalId!
    await page.evaluate((id) => window.wu.invoke('terminal:write', { id, data: 'fin\r' }), terminalId)
    await expect(panel.getByText('Essai 2 : terminé')).toBeVisible()
    expect((await workers())[0]!.status).toBe('done')
  } finally {
    await app.close()
  }
})

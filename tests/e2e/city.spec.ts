import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
import { electronOptions } from './electron-profile'
import { DatabaseSync } from 'node:sqlite'
import axe from 'axe-core'
import type { AgentBubble } from '../../src/shared/ipc'

test('la Ville affiche la vraie session et rouvre son terminal sans WebGL', async () => {
  using sandbox = mkdtempDisposableSync(join(tmpdir(), 'wu-e2e-city-'))
  const repo = join(sandbox.path, 'projet')
  const config = join(sandbox.path, 'config')
  mkdirSync(join(config, 'workflow-ultimate'), { recursive: true })
  writeFileSync(
    join(config, 'workflow-ultimate/settings.json'),
    JSON.stringify({
      orcaImport: { seen: true, workspaces: join(sandbox.path, 'worktrees') },
    }),
  )
  execFileSync('git', ['init', '-qb', 'main', repo])
  execFileSync('git', [
    '-C',
    repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.test',
    'commit',
    '--allow-empty',
    '-qm',
    'Base',
  ])

  const app = await _electron.launch(electronOptions(sandbox.path, {
    WU_CODEX_BIN: resolve('tests/fixtures/fake-agent'),
    WU_FAKE_AGENT_SCENARIO: 'question',
    WU_FAKE_AGENT_PROMPT: join(sandbox.path, 'prompt'), // le faux agent lit le collage avant de poser sa question
  }))
  try {
    const page = await app.firstWindow()
    const navigation = page.getByRole('navigation', { name: 'Espaces de travail' })
    await expect(navigation.getByRole('button', { name: 'Atelier' })).toBeVisible()
    const { id: projectId } = await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    const title = 'Vérifier l’accessibilité'
    await page.evaluate(
      async ({ projectId, title }) => {
        const [task] = await window.wu.invoke('tasks:create', { projectId, title, body: '' })
        await window.wu.invoke('tasks:dispatch', { projectId, id: task!.id, agent: 'codex' })
      },
      { projectId, title },
    )
    const terminal = page.getByRole('tab', { name: /Codex .*attend une réponse/ })
    await expect(terminal).toBeVisible()

    {
      using db = new DatabaseSync(join(sandbox.path, 'data', 'workflow-ultimate', 'app.db'))
      db.prepare(
        "INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'codex', ?, 'done', 0, 0)",
      ).run(randomUUID(), repo)
    }

    // Le terminal déjà démarré garde son contexte. Seul le prochain contexte de la ville est indisponible.
    await page.evaluate(() => {
      const original = HTMLCanvasElement.prototype.getContext
      Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
        value(kind: string, ...args: unknown[]) {
          return kind === 'webgl2' ? null : Reflect.apply(original, this, [kind, ...args])
        },
      })
    })
    await navigation.getByRole('button', { name: 'Ville', exact: true }).click()
    const city = page.getByRole('region', { name: 'Ville', exact: true })
    await expect(city.getByRole('status')).toContainText('WebGL est indisponible')
    const list = city.getByRole('region', { name: 'Liste des agents' })
    await expect(list.getByRole('listitem')).toHaveCount(1)
    await expect(list.getByText(title, { exact: true })).toBeVisible()
    const agent = list.getByRole('button', { name: /^Codex · / })
    await agent.focus()
    await agent.press('Enter')
    const sheet = city.getByRole('region', { name: 'Fiche de l’agent' })
    await expect(sheet.getByRole('definition').filter({ hasText: 'attend une réponse' })).toBeVisible()
    await expect(sheet.getByText(/feat\/task-/)).toBeVisible()
    await expect(sheet.getByRole('img', { name: /^Portrait de la mascotte/ })).toBeVisible()

    const bubbles = sheet.getByRole('list', { name: 'Bulles de la session' })
    await sheet.getByLabel('Texte de la bulle').fill('Penser aux tests')
    await sheet.getByLabel('Type de bulle').selectOption('rappel')
    await sheet.getByRole('button', { name: 'Ajouter' }).click()
    await expect(bubbles.getByText('Rappel : Penser aux tests')).toBeVisible()
    await expect(sheet.getByLabel('Texte de la bulle')).toHaveValue('')
    await expect.poll(() => page.evaluate(() => window.wu.invoke('bubbles:list', {}))).toMatchObject([
      { kind: 'rappel', text: 'Penser aux tests' },
    ])
    await bubbles.getByRole('button', { name: /^Retirer la bulle/ }).click()
    await expect(bubbles.getByRole('listitem')).toHaveCount(0)

    await page.evaluate((source) => (0, eval)(source), axe.source)
    const violations = await page.evaluate(async () => {
      const { violations } = await (window as Window & { axe: typeof axe }).axe.run('.city-view')
      return violations
        .filter(({ impact, id }) => impact === 'serious' || impact === 'critical' || id === 'color-contrast')
        .map(({ id, nodes }) => ({ id, elements: nodes.map(({ target }) => target) }))
    })
    expect(violations).toEqual([])

    await sheet.getByRole('button', { name: 'Ouvrir le terminal' }).click()
    await expect(city).toBeHidden()
    await expect(terminal).toHaveAttribute('aria-selected', 'true')
  } finally {
    await app.close()
  }
})

test('la fiche et la liste suivent l’activité Claude jusqu’à la fin du tour', async () => {
  using sandbox = mkdtempDisposableSync(join(tmpdir(), 'wu-e2e-activity-'))
  const repo = join(sandbox.path, 'projet')
  execFileSync('git', ['init', '-qb', 'main', repo])
  execFileSync('git', [
    '-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.test',
    'commit', '--allow-empty', '-qm', 'Base',
  ])
  const fakeClaude = join(sandbox.path, 'claude')
  writeFileSync(fakeClaude, `#!/usr/bin/env node
const { execSync } = require('node:child_process')
const { createInterface } = require('node:readline')
const { hooks } = JSON.parse(process.argv[process.argv.indexOf('--settings') + 1])
function run(event, payload) {
  execSync(hooks[event][0].hooks[0].command, { input: JSON.stringify(payload) })
}
run('UserPromptSubmit', {})
run('PreToolUse', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' } })
createInterface({ input: process.stdin }).once('line', () => run('Stop', {}))
`, { mode: 0o700 })

  const app = await _electron.launch(electronOptions(sandbox.path, { WU_CLAUDE_BIN: fakeClaude }))
  try {
    const page = await app.firstWindow()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Claude Code dans projet' }).click()
    await page.getByRole('button', { name: 'Ville', exact: true }).click()

    const city = page.getByRole('region', { name: 'Ville', exact: true })
    const list = city.getByRole('region', { name: 'Liste des agents' })
    const sheet = city.getByRole('region', { name: 'Fiche de l’agent' })
    const activity = (region: typeof list) => region.getByRole('definition').filter({ hasText: /^Tests$/ })
    await expect(activity(list)).toBeVisible()
    await expect(activity(sheet)).toBeVisible()

    const [session] = await page.evaluate(() => window.wu.invoke('agents:list', {}))
    await page.evaluate((id) => window.wu.invoke('terminal:write', { id, data: '\n' }), session!.terminalId!)
    await expect(sheet.getByRole('definition').filter({ hasText: /terminé$/ })).toBeVisible()
    await expect(activity(list)).toHaveCount(0)
    await expect(activity(sheet)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('chaque fiche garde son brouillon de bulle pendant la saisie et l’enregistrement', async () => {
  using sandbox = mkdtempDisposableSync(join(tmpdir(), 'wu-e2e-bubbles-'))
  for (const name of ['alpha', 'beta']) execFileSync('git', ['init', '-q', join(sandbox.path, name)])
  const app = await _electron.launch(electronOptions(sandbox.path, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
    WU_FAKE_AGENT_SCENARIO: 'question',
  }))
  try {
    const page = await app.firstWindow()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const name of ['alpha', 'beta'])
      await page.evaluate((path) => window.wu.invoke('projects:add', { path }), join(sandbox.path, name))
    await page.reload()
    await page.getByRole('button', { name: 'Claude Code dans alpha' }).click()
    await expect(page.getByRole('tab', { name: /Claude Code · alpha/ })).toContainText('attend une réponse')
    await page.getByRole('treeitem', { name: 'beta', exact: true }).press('ArrowRight')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Claude Code dans beta' }).click()
    await expect(page.getByRole('tab', { name: /Claude Code · beta/ })).toContainText('attend une réponse')
    await page.getByRole('button', { name: 'Ville', exact: true }).click()

    const list = page.getByRole('region', { name: 'Liste des agents' })
    const sheet = page.getByRole('region', { name: 'Fiche de l’agent' })
    const selectAgent = (name: string) => list.getByRole('listitem')
      .filter({ has: page.getByRole('definition').filter({ hasText: new RegExp(`^${name} · `) }) })
      .getByRole('button').click()
    const text = sheet.getByLabel('Texte de la bulle')
    const kind = sheet.getByLabel('Type de bulle')
    const add = sheet.getByRole('button', { name: 'Ajouter' })
    await selectAgent('alpha')
    await text.fill('Premier rappel pour alpha')
    await kind.selectOption('rappel')
    await selectAgent('beta')
    await expect(text).toHaveValue('')
    await expect(kind).toHaveValue('note')
    await text.fill('Note de beta')
    await selectAgent('alpha')
    await expect(text).toHaveValue('Premier rappel pour alpha')
    await expect(kind).toHaveValue('rappel')

    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('bubbles:add')
      ipcMain.handle('bubbles:add', async (_event, bubble: Omit<AgentBubble, 'id'>) => {
        if (bubble.text === 'Note de beta') throw new Error('Session introuvable.')
        await new Promise<void>((resolve) => ipcMain.once('e2e:confirm-bubble', () => resolve()))
        return [{ ...bubble, id: 1 }] satisfies AgentBubble[]
      })
    })
    await add.click()
    await expect.poll(() => app.evaluate(({ ipcMain }) => ipcMain.listenerCount('e2e:confirm-bubble'))).toBe(1)
    await text.fill('Nouveau rappel pour alpha')
    await selectAgent('beta')
    await app.evaluate(({ ipcMain }) => { ipcMain.emit('e2e:confirm-bubble') })
    await expect(text).toHaveValue('Note de beta')
    await add.click()
    await expect(sheet.getByRole('alert')).toHaveText('Impossible d’enregistrer la bulle. Réessayez.')
    await expect(text).toHaveValue('Note de beta')
    await expect(kind).toHaveValue('note')
    await selectAgent('alpha')
    await expect(sheet.getByRole('list', { name: 'Bulles de la session' })).toContainText('Rappel : Premier rappel pour alpha')
    await expect(text).toHaveValue('Nouveau rappel pour alpha')
    await expect(sheet.getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

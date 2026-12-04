import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
import { electronOptions } from './electron-profile'
import { DatabaseSync } from 'node:sqlite'
import axe from 'axe-core'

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

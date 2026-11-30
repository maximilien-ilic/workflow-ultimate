import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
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

  const app = await _electron.launch({
    args: ['out/main/index.js', '--user-data-dir=' + join(sandbox.path, 'profile')],
    env: {
      ...process.env,
      XDG_CONFIG_HOME: config,
      XDG_DATA_HOME: join(sandbox.path, 'data'),
      WU_CODEX_BIN: resolve('tests/fixtures/fake-agent'),
      FAKE_AGENT_SCENARIO: 'question',
    },
  })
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

import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'

let dir: string
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wu-quick-launch-selection-'))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

function coldLauncher(app: ElectronApplication) {
  const isLauncher = (page: Page) => page.url().endsWith('#quick-launch')
  return app.windows().find(isLauncher) ?? app.waitForEvent('window', { predicate: isLauncher, timeout: 5_000 })
}

function launcherFixture() {
  const config = join(dir, 'config')
  const workspace = join(dir, 'worktrees')
  const repos = ['a', 'b'].map((name) => ({
    name: `projet-${name}`, branch: `branche-${name}`, path: join(dir, `projet-${name}`),
  }))
  for (const { path, branch } of repos) {
    execFileSync('git', ['init', '-q', '-b', branch, path])
    execFileSync('git', ['-C', path, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init', '--allow-empty'])
  }
  mkdirSync(join(config, 'workflow-ultimate'), { recursive: true })
  writeFileSync(join(config, 'workflow-ultimate/settings.json'), JSON.stringify({
    orcaImport: { seen: true, workspaces: workspace },
  }))
  // shortcut: le runner Ubuntu isolé ne peut pas initialiser le sandbox Chromium.
  const noSandbox = process.env['CI'] ? ['--no-sandbox'] : []
  const args = [...noSandbox, 'out/main/index.js', '--user-data-dir=' + join(dir, 'profile')]
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: config,
    XDG_DATA_HOME: join(dir, 'data'),
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
    FAKE_AGENT_SCENARIO: 'question',
  }
  return { args, env, repos, workspace }
}

test('rappeler le lanceur actualise le worktree actif et conserve le prompt', async () => {
  const { args, env, repos, workspace } = launcherFixture()
  const app = await _electron.launch({ args, env })
  try {
    const main = await app.firstWindow()
    for (const { path } of repos) await main.evaluate((path) => window.wu.invoke('projects:add', { path }), path)
    await main.reload()
    const pick = (index: number) => main.getByRole('treeitem', { name: repos[index]!.branch, exact: true }).click()
    const exe = app.process().spawnfile
    const recall = () => promisify(execFile)(exe, [...args, '--action', 'agents.quick-launch'], { env, timeout: 5_000 })
    const open = async () => {
      const [opened] = await Promise.all([app.waitForEvent('window', { timeout: 5_000 }), recall()])
      return opened
    }
    const current = (index: number) => `Actif · ${repos[index]!.name} · ${repos[index]!.branch}`
    await pick(0)
    const launcher = await open()
    const prompt = launcher.getByRole('textbox', { name: 'Prompt' })
    await expect(launcher.getByRole('option', { name: current(0), exact: true })).toHaveCount(1)
    await prompt.fill('Garder le texte')
    await pick(1)
    await recall()
    await expect(launcher.getByRole('option', { name: current(1), exact: true })).toHaveCount(1)
    expect(app.windows()).toEqual([main, launcher])
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(2)
    await expect(prompt).toHaveValue('Garder le texte')
    await launcher.getByRole('button', { name: 'Lancer' }).click()
    await expect(main.getByRole('tab', { name: /Claude Code · projet-b/ })).toHaveAttribute('aria-selected', 'true')

    const create = await open()
    await expect(create.getByRole('option', { name: current(1), exact: true })).toHaveCount(1)
    await pick(0)
    await recall()
    await expect(create.getByRole('option', { name: current(0), exact: true })).toHaveCount(1)
    await create.getByRole('textbox', { name: 'Prompt' }).fill('Nouvelle branche')
    await create.getByRole('combobox', { name: 'Worktree', exact: true }).selectOption('new')
    await create.getByRole('textbox', { name: 'Nom de la branche' }).fill('nouvelle')
    await create.getByRole('button', { name: 'Lancer' }).click()
    await expect(main.getByRole('tab', { name: /Claude Code · nouvelle/ })).toHaveAttribute('aria-selected', 'true')
    const sessions = await main.evaluate(() => window.wu.invoke('agents:list', {}))
    expect(sessions.map(({ cwd }) => cwd).sort()).toEqual([
      join(dir, 'projet-b'), join(workspace, 'projet-a', 'nouvelle'),
    ].sort())
  } finally {
    await app.close()
  }
})

test('à froid avec --action, restaure le worktree puis demande un choix s’il a été supprimé', async () => {
  const { args, env, repos } = launcherFixture()
  const repo = repos[1]!
  const linked = join(dir, 'recent')
  execFileSync('git', ['-C', repo.path, 'worktree', 'add', '-qb', 'recent', linked])
  const app = await _electron.launch({ args, env })
  try {
    const main = await app.firstWindow()
    for (const { path } of repos) await main.evaluate((path) => window.wu.invoke('projects:add', { path }), path)
    await main.reload()
    await main.getByRole('treeitem', { name: 'recent', exact: true }).click()
    await expect.poll(() => main.evaluate(() => JSON.parse(localStorage.getItem('wu.workspace-recents') ?? '[]')[0]))
      .toBe(`worktree:${linked}`)
  } finally {
    await app.close()
  }

  const coldArgs = [...args, '--action', 'agents.quick-launch']
  const restored = await _electron.launch({ args: coldArgs, env })
  try {
    const launcher = await coldLauncher(restored)
    await expect(launcher.getByRole('combobox', { name: 'Worktree' })).toHaveValue('active')
    await expect(launcher.getByRole('option', { name: 'Actif · projet-b · recent', exact: true })).toHaveCount(1)
    await expect(launcher.getByRole('textbox', { name: 'Prompt' })).toBeFocused()
  } finally {
    await restored.close()
  }

  execFileSync('git', ['-C', repo.path, 'worktree', 'remove', linked])
  const missing = await _electron.launch({ args: coldArgs, env })
  try {
    const main = await missing.firstWindow()
    const launcher = await coldLauncher(missing)
    const worktree = launcher.getByRole('combobox', { name: 'Worktree' })
    const launch = launcher.getByRole('button', { name: 'Lancer' })
    await expect(worktree.locator('option:checked')).toHaveText('Choisir un worktree')
    await launcher.getByRole('textbox', { name: 'Prompt' }).fill('Cible explicite')
    await expect(launch).toBeDisabled()
    await worktree.selectOption({ label: 'projet-b · branche-b' })
    await launch.click()
    await expect(main.getByRole('tab', { name: /Claude Code · projet-b/ })).toHaveAttribute('aria-selected', 'true')
    const sessions = await main.evaluate(() => window.wu.invoke('agents:list', {}))
    expect(sessions.map(({ cwd }) => cwd)).toEqual([repo.path])
  } finally {
    await missing.close()
  }
})

test('un projet récent sans worktree ne sélectionne pas un autre projet', async () => {
  const { args, env, repos } = launcherFixture()
  const unavailable = repos[0]!.path
  const other = repos[1]!.path
  const app = await _electron.launch({ args, env })
  try {
    const main = await app.firstWindow()
    await expect(main.getByRole('navigation', { name: 'Espaces de travail' })).toBeVisible()
    const project = await main.evaluate(async ({ unavailable, other }) => {
      await window.wu.invoke('projects:add', { path: other })
      return window.wu.invoke('projects:add', { path: unavailable })
    }, { unavailable, other })
    await main.evaluate((id) => {
      localStorage.setItem('wu.workspace-recents', JSON.stringify([`project:${id}`]))
    }, project.id)
    renameSync(unavailable, `${unavailable}-déplacé`)
    const [launcher] = await Promise.all([
      app.waitForEvent('window', { timeout: 5_000 }),
      promisify(execFile)(app.process().spawnfile, [...args, '--action', 'agents.quick-launch'], { env, timeout: 5_000 }),
    ])
    const worktree = launcher.getByRole('combobox', { name: 'Worktree' })
    await expect(worktree.getByRole('option', { name: 'projet-b · branche-b', exact: true })).toHaveCount(1)
    await expect(worktree.locator('option:checked')).toHaveText('Choisir un worktree')
    await expect(launcher.getByRole('button', { name: 'Lancer' })).toBeDisabled()
  } finally {
    await app.close()
  }
})

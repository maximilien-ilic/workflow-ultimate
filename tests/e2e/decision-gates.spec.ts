import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

const exec = promisify(execFile)
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`
const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '')

// shortcut: le runner Ubuntu de la CI ne peut pas initialiser le sandbox Chromium ; en local, le sandbox
// reste actif (AGENTS.md). Retirer le flag quand le runner le pourra.
const noSandbox = process.env['CI'] ? ['--no-sandbox'] : []

test('une porte bloque la tâche jusqu’au choix de l’humain, remis à l’agent comme un prompt', async ({ profileDir }) => {
  // Chaque appel de la CLI démarre un processus Electron.
  test.setTimeout(120_000)
  const repo = join(profileDir, 'projet')
  const config = join(profileDir, 'config', 'workflow-ultimate')
  mkdirSync(config, { recursive: true })
  writeFileSync(join(config, 'settings.json'), JSON.stringify({
    orcaImport: { seen: true, workspaces: join(profileDir, 'worktrees') },
  }))
  execFileSync('git', ['init', '-qb', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init', '--allow-empty'])

  // L'agent note son WU_SESSION_ID, puis chaque ligne reçue ; un tour finit avec chaque collage.
  const agent = join(profileDir, 'agent')
  const hooks = join(profileDir, 'hooks.txt')
  const notify = quote(resolve('resources/wu-notify')) + ' claude-code'
  writeFileSync(agent, `#!/bin/sh
printf '\\033[?2004h'
printf '%s\\n' "$WU_SESSION_ID" >> ${quote(hooks)}
${notify} session-ready
while IFS= read -r line; do
  printf '%s\\n' "$line" >> ${quote(profileDir)}/"received-$WU_SESSION_ID.txt"
  case "$line" in *'[201~'*) ${notify} prompt-submitted; ${notify} turn-finished ;; esac
done
`, { mode: 0o700 })
  const options = electronOptions(profileDir, { WU_CLAUDE_BIN: agent })
  const app = await _electron.launch(options)
  const executable = await app.evaluate(() => process.execPath)
  const cliArgs = [...noSandbox, ...options.args.map((arg) => (arg.endsWith('.js') ? resolve(arg) : arg))]
  const cli = async (hook: string, ...args: string[]) => JSON.parse((await exec(executable, [...cliArgs, ...args],
    { env: { ...options.env, WU_SESSION_ID: hook }, timeout: 60_000 })).stdout)

  try {
    const page = await app.firstWindow()
    const { id: projectId } = await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    const tasks = await page.evaluate((projectId) =>
      window.wu.invoke('tasks:create', { projectId, title: 'Front', body: '' }), projectId)
    await page.evaluate(([projectId, taskId]) =>
      window.wu.invoke('workers:start', { projectId: projectId as string, taskId: taskId as number, agent: 'claude-code' }),
    [projectId, tasks[0]!.id])
    await expect.poll(() => read(hooks).trim(), { timeout: 30_000 }).not.toBe('')
    const hook = read(hooks).trim()
    await page.reload()
    await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()

    expect(await cli(hook, 'gate', 'Quelle base ?', 'SQLite', 'Postgres')).toEqual({ id: 1, status: 'open' })
    // Une seule porte à la fois : la tâche est déjà bloquée.
    await expect(cli(hook, 'gate', 'Et le port ?', '80', '8080')).rejects.toMatchObject({ code: 1, stderr: /attend déjà/ })

    await page.keyboard.press('Control+Shift+K')
    const board = page.getByRole('region', { name: 'Tableau de tâches' })
    await expect(board.getByRole('region', { name: 'Décisions en attente' }))
      .toContainText('Tâche « Front » bloquée')

    await page.getByRole('button', { name: 'Ouvrir l’accueil' }).click()
    const home = page.getByRole('region', { name: 'Décisions en attente' })
    await expect(home).toContainText('projet · Tâche « Front » bloquée')
    await expect(home).toContainText('Quelle base ?')
    await home.getByRole('group', { name: 'Choix pour la décision n°1' }).getByRole('button', { name: 'Postgres' }).click()
    await expect(home).toBeHidden()
    await expect.poll(() => read(join(profileDir, `received-${hook}.txt`)), { timeout: 30_000 })
      .toContain('Décision n°1 de l’humain à ta question « Quelle base ? » : Postgres')
    // La porte tranchée, le worker peut en ouvrir une autre.
    expect(await cli(hook, 'gate', 'Et le port ?', '80', '8080')).toEqual({ id: 2, status: 'open' })
  } finally {
    await app.close()
  }
})

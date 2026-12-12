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

test('un run regroupe deux workers qui se posent des questions, l’humain répond et reçoit les escalades', async ({ profileDir }) => {
  // Chaque appel de la CLI démarre un processus Electron.
  test.setTimeout(180_000)
  const repo = join(profileDir, 'projet')
  const config = join(profileDir, 'config', 'workflow-ultimate')
  mkdirSync(config, { recursive: true })
  writeFileSync(join(config, 'settings.json'), JSON.stringify({
    orcaImport: { seen: true, workspaces: join(profileDir, 'worktrees') },
  }))
  execFileSync('git', ['init', '-qb', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init', '--allow-empty'])

  // Chaque agent note son WU_SESSION_ID, puis chaque ligne reçue ; un tour finit avec chaque collage.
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
  const cli = async (hook: string, ...args: string[]) => JSON.parse((await exec(executable, [...cliArgs, 'runs', ...args],
    { env: { ...options.env, WU_SESSION_ID: hook }, timeout: 60_000 })).stdout)
  const received = (hook: string) => read(join(profileDir, `received-${hook}.txt`))

  try {
    const page = await app.firstWindow()
    const { id: projectId } = await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    for (const title of ['Front', 'API']) {
      const tasks = await page.evaluate(([projectId, title]) =>
        window.wu.invoke('tasks:create', { projectId: projectId!, title: title!, body: '' }), [projectId, title])
      const task = tasks.find((created) => created.title === title)!
      await page.evaluate(([projectId, taskId]) =>
        window.wu.invoke('workers:start', { projectId: projectId as string, taskId: taskId as number, agent: 'claude-code' }),
      [projectId, task.id])
    }
    await expect.poll(() => read(hooks).trim().split('\n').length, { timeout: 30_000 }).toBe(2)
    await page.reload()
    await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
    await page.keyboard.press('Control+Shift+K')
    const board = page.getByRole('region', { name: 'Tableau de tâches' })
    const panel = board.getByRole('region', { name: 'Runs' })
    const form = panel.getByRole('form', { name: 'Nouveau run' })
    await form.getByLabel('Titre du run').fill('Lot 1')
    await form.getByRole('checkbox', { name: /Front/ }).check()
    await form.getByRole('checkbox', { name: /API/ }).check()
    await form.getByRole('button', { name: 'Créer le run' }).click()
    await expect(panel.getByText('Aucune question.')).toBeVisible()

    const [first, second] = read(hooks).trim().split('\n')
    const shown = await cli(first!, 'show')
    expect(shown).toMatchObject({ title: 'Lot 1', workers: [{ title: 'Front' }, { title: 'API' }] })
    const front = shown.workers.find((worker: { title: string }) => worker.title === 'Front').id
    const api = shown.workers.find((worker: { title: string }) => worker.title === 'API').id
    const [asker, target] = shown.workerId === front ? [first!, second!] : [second!, first!]

    // Front interroge API, qui reçoit la question comme un prompt et répond par la CLI.
    const asked = cli(asker, 'ask', String(api), 'Quel port ?', '--timeout', '30')
    await expect.poll(() => received(target), { timeout: 30_000 }).toContain('Question n°1')
    expect(received(target)).toContain('workflow-ultimate runs reply 1')
    expect(await cli(target, 'reply', '1', '5173')).toEqual({ id: 1, status: 'answered' })
    expect(await asked).toEqual({ id: 1, status: 'answered', answer: '5173' })

    // Question à l'humain : il répond depuis le tableau.
    const human = cli(asker, 'ask', 'human', 'On fusionne ?', '--timeout', '30')
    await panel.getByLabel('Réponse à la question n°2').fill('Oui')
    await panel.getByRole('button', { name: 'Répondre' }).click()
    expect(await human).toEqual({ id: 2, status: 'answered', answer: 'Oui' })

    // Sans réponse d'API au délai, la question passe à l'humain ; sa réponse arrive comme un prompt.
    await expect(cli(asker, 'ask', String(api), 'Quelle base ?', '--timeout', '2'))
      .rejects.toMatchObject({ code: 124, stdout: /"status": "escalated"/ })
    const history = panel.getByRole('list', { name: 'Questions du run' })
    await expect(history.getByRole('listitem').nth(2)).toContainText('escaladée')
    await panel.getByLabel('Réponse à la question n°3').fill('SQLite')
    await panel.getByRole('button', { name: 'Répondre' }).click()
    await expect.poll(() => received(asker), { timeout: 30_000 }).toContain('Réponse de l’humain à ta question n°3 : SQLite')

    await expect(history.getByRole('listitem')).toHaveText([
      /n°1 · worker \d+ \(Front\) → worker \d+ \(API\) · répondue.*Quel port \?.*5173/,
      /n°2 · worker \d+ \(Front\) → vous · répondue.*On fusionne \?.*Oui/,
      /n°3 · worker \d+ \(Front\) → worker \d+ \(API\) · répondue.*Quelle base \?.*SQLite/,
    ])
    await expect(cli(target, 'reply', '3', 'tard')).rejects.toMatchObject({ code: 1, stderr: /déjà répondue/ })

    // Projet retiré pendant une attente : la commande rend la main sans attendre son délai.
    const abandoned = expect(cli(asker, 'ask', 'human', 'Encore là ?', '--timeout', '300'))
      .rejects.toMatchObject({ code: 1, stderr: /projet de ce run a été retiré/ })
    await expect(history.getByRole('listitem')).toHaveCount(4, { timeout: 30_000 })
    expect(await page.evaluate((id) => window.wu.invoke('projects:removeChecked', { id, confirmedTaskCount: 2 }), projectId))
      .toMatchObject({ removed: true })
    await abandoned
  } finally {
    await app.close()
  }
})

test('après un changement de projet, les lectures et réponses en retard de l’ancien projet ne s’affichent pas', async ({ profileDir }) => {
  const repos = ['alpha', 'beta'].map((name) => join(profileDir, name))
  for (const repo of repos) execFileSync('git', ['init', '-qb', 'main', repo])
  const app = await _electron.launch(electronOptions(profileDir))

  try {
    const page = await app.firstWindow()
    const ids = await page.evaluate(async (paths) => {
      const added: string[] = []
      for (const path of paths) added.push((await window.wu.invoke('projects:add', { path })).id)
      return added
    }, repos)
    // Faux runs : chaque projet a une question à l'humain ; la lecture de beta et les réponses attendent le test.
    await app.evaluate(({ ipcMain }, [alpha, beta]) => {
      const run = (id: number, name: string) => [{ id, title: `Run ${name}`, workerIds: [], messages: [{
        id, fromWorkerId: id, toWorkerId: null, question: `Question ${name}`, status: 'pending',
        answer: null, answeredBy: null, createdAt: 0,
      }] }]
      ipcMain.removeHandler('runs:list')
      ipcMain.handle('runs:list', async (_event, { projectId }: { projectId: string }) => {
        if (projectId === alpha) return run(1, 'alpha')
        await new Promise<void>((resolve) => ipcMain.once('e2e:release-list', () => resolve()))
        return projectId === beta ? run(2, 'beta') : []
      })
      ipcMain.removeHandler('runs:reply')
      ipcMain.handle('runs:reply', async () => {
        const failed = await new Promise<boolean>((resolve) => ipcMain.once('e2e:release-reply', resolve))
        if (failed) throw new Error('Réponse alpha refusée')
        return run(1, 'alpha')
      })
    }, ids)
    const waiting = (channel: string) => expect.poll(() =>
      app.evaluate(({ ipcMain }, channel) => ipcMain.listenerCount(channel), channel)).toBeGreaterThan(0)
    const release = async (channel: string, failed = false) => {
      await waiting(channel)
      await app.evaluate(({ ipcMain }, [channel, failed]) => { ipcMain.emit(channel as string, failed) }, [channel, failed])
      // Aller-retour IPC : la réponse libérée est traitée par le renderer avant les assertions suivantes.
      await page.evaluate(() => window.wu.invoke('projects:list', {}))
    }
    const board = page.getByRole('region', { name: 'Tableau de tâches' })
    const select = async (name: string) => {
      await page.keyboard.press('Control+Shift+O')
      await page.getByRole('dialog', { name: 'Projets et worktrees' }).getByRole('option', { name, exact: true }).click()
    }
    const nothingFromAlpha = async () => {
      await expect(board).not.toContainText('alpha')
      await expect(board.getByLabel('Réponse à la question n°1')).toHaveCount(0)
      await expect(board.getByRole('alert')).toHaveCount(0)
    }

    await page.reload()
    await expect(page.getByRole('treeitem', { name: 'beta', exact: true })).toBeVisible()
    await page.keyboard.press('Control+Shift+K')
    // Une réponse acceptée puis une réponse refusée, toutes deux arrivées après le passage à beta.
    for (const failed of [false, true]) {
      await select('alpha')
      await board.getByLabel('Réponse à la question n°1').fill('Oui')
      await board.getByRole('button', { name: 'Répondre' }).click()
      await waiting('e2e:release-reply')
      await select('beta')
      await waiting('e2e:release-list')
      await nothingFromAlpha()
      await release('e2e:release-reply', failed)
      await nothingFromAlpha()
      await release('e2e:release-list')
      await expect(board.getByLabel('Réponse à la question n°2')).toBeVisible()
      await nothingFromAlpha()
    }
  } finally {
    await app.close()
  }
})

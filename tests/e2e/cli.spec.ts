import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

const exec = promisify(execFile)
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

// shortcut: le runner Ubuntu de la CI ne peut pas initialiser le sandbox Chromium ; en local, le sandbox
// reste actif (AGENTS.md). Retirer le flag quand le runner le pourra.
const noSandbox = process.env['CI'] ? ['--no-sandbox'] : []

test('la CLI interroge l’instance unique en JSON, et donne son contexte à un agent', async ({ profileDir }) => {
  // Chaque appel de la CLI démarre un processus Electron.
  test.setTimeout(120_000)
  const repo = join(profileDir, 'proj')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'])

  // Le faux agent lance la CLI depuis son terminal, avec l'environnement que l'appli lui donne.
  const agent = join(profileDir, 'agent')
  const contextFile = join(profileDir, 'context.json')
  const stopFile = join(profileDir, 'stop')
  const options = electronOptions(profileDir, { WU_CLAUDE_BIN: agent })
  const app = await _electron.launch(options)
  const executable = await app.evaluate(() => process.execPath)
  // Chemin absolu du script : le faux agent tourne dans le dépôt du projet.
  const cliArgs = [...noSandbox, ...options.args.map((arg) => (arg.endsWith('.js') ? resolve(arg) : arg))]
  const cli = (...args: string[]) => exec(executable, [...cliArgs, ...args], { env: options.env, timeout: 30_000 })
  // Sans --user-data-dir : l'agent n'a que son environnement pour trouver l'instance.
  const command = [executable, ...cliArgs.filter((arg) => !arg.startsWith('--user-data-dir=')), 'context']
    .map(quote).join(' ')
  // Le journal de Chromium va sur la sortie d'erreur : seule la sortie standard est du JSON.
  writeFileSync(agent, `#!/bin/sh\n${command} > ${quote(contextFile)} 2> ${quote(contextFile + '.err')}\nprintf '\\033[32mAGENT PRET\\033[0m\\n'\nwhile [ ! -f ${quote(stopFile)} ]; do sleep 0.2; done\nexit 3\n`, { mode: 0o700 })

  try {
    const page = await app.firstWindow()
    const project = await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)

    const projects = await cli('projects', 'list')
    expect(JSON.parse(projects.stdout)).toEqual([project])
    const worktrees = await cli('worktrees', 'list', '--project', project.id)
    expect(JSON.parse(worktrees.stdout)).toEqual([{ projectId: project.id, path: repo, branch: 'main', main: true }])
    expect(JSON.parse((await cli('tasks', 'list')).stdout)).toEqual([])
    expect((await cli('--help')).stdout).toContain('Usage : workflow-ultimate <commande>')
    await expect(cli('projets', 'list')).rejects.toMatchObject({
      code: 2, stdout: '', stderr: /\{"error":"Commande inconnue : projets"\}/,
    })
    await expect(cli('tasks', 'list', '--project', 'inconnu')).rejects.toMatchObject({ code: 1, stderr: /not_found/ })
    await expect(cli('context')).rejects.toMatchObject({ code: 2, stderr: /WU_SESSION_ID/ })

    await page.reload()
    await page.getByRole('button', { name: 'Claude Code dans proj' }).click()
    // Le fichier est créé par la redirection avant la fin de la commande : on attend un JSON complet.
    const readContext = () => existsSync(contextFile) ? readFileSync(contextFile, 'utf8') : ''
    await expect.poll(readContext, { timeout: 30_000 }).toMatch(/\}\s*$/)
    const context = JSON.parse(readContext())
    expect(context).toMatchObject({ session: { agent: 'claude-code', cwd: repo }, project, task: null })
    const terminals = JSON.parse((await cli('terminals', 'list')).stdout)
    expect(terminals).toEqual([expect.objectContaining({ id: context.session.terminalId, cwd: repo })])

    const id: string = context.session.terminalId
    const wait = async (until: string, timeout: string) =>
      JSON.parse((await cli('terminals', 'wait', id, '--for', until, '--timeout', timeout)).stdout)
    expect(await wait('idle', '20')).toEqual({ id, reason: 'idle' })
    await expect(wait('exit', '1')).rejects.toMatchObject({ code: 124, stdout: /"reason": "timeout"/ })
    expect(JSON.parse((await cli('terminals', 'read', id)).stdout).lines).toContain('AGENT PRET')
    const exited = wait('exit', '25')
    writeFileSync(stopFile, '')
    expect(await exited).toEqual({ id, reason: 'exit', exitCode: 3 })
    await expect(cli('terminals', 'read', 'inconnu')).rejects.toMatchObject({ code: 1, stderr: /not_found/ })
  } finally {
    await app.close()
  }

  await expect(cli('projets', 'list')).rejects.toMatchObject({
    code: 2, stdout: '', stderr: /\{"error":"Commande inconnue : projets"\}/,
  })
  await expect(cli('projects', 'list')).rejects.toMatchObject({ code: 1, stderr: /pas lancé/ })
})

test('sessions send passe par la file et --wait rend la main d’après les hooks', async ({ profileDir }) => {
  test.setTimeout(120_000)
  const repo = join(profileDir, 'proj')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', repo])

  // Un tour par message reçu : « lent » dure assez pour dépasser un délai, « question » interroge l'utilisateur.
  const agent = join(profileDir, 'agent')
  const received = join(profileDir, 'received.txt')
  const notify = quote(resolve('resources/wu-notify')) + ' claude-code'
  writeFileSync(agent, `#!/bin/sh
printf '\\033[?2004h'
${notify} session-ready
${notify} prompt-submitted
${notify} turn-finished
while IFS= read -r line; do
  printf '%s\\n' "$line" >> ${quote(received)}
  case "$line" in
    *question*) ${notify} needs-input ;;
    *lent*) sleep 8; ${notify} turn-finished ;;
    *) ${notify} turn-finished ;;
  esac
done
`, { mode: 0o700 })
  const options = electronOptions(profileDir, { WU_CLAUDE_BIN: agent })
  const app = await _electron.launch(options)
  const executable = await app.evaluate(() => process.execPath)
  const cliArgs = [...noSandbox, ...options.args.map((arg) => (arg.endsWith('.js') ? resolve(arg) : arg))]
  const cli = async (...args: string[]) =>
    JSON.parse((await exec(executable, [...cliArgs, ...args], { env: options.env, timeout: 30_000 })).stdout)

  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Claude Code dans proj' }).click()
    await expect.poll(async () => (await cli('sessions', 'list'))[0]?.state, { timeout: 30_000 }).toBe('done')
    const id: string = (await cli('sessions', 'list'))[0].id
    const send = (message: string, timeout: string) => cli('sessions', 'send', id, message, '--wait', '--timeout', timeout)

    expect(await send('bonjour', '30')).toEqual({ id, status: 'sent', state: 'done' })
    await expect(send('lent', '1')).rejects.toMatchObject({ code: 124, stdout: /"reason": "timeout"/ })
    // L'agent travaille encore : le message attend en file, puis son propre tour.
    expect(await send('suite', '30')).toEqual({ id, status: 'sent', state: 'done' })
    expect(readFileSync(received, 'utf8')).toContain('suite')
    expect(await send('question', '30')).toEqual({ id, status: 'sent', state: 'waiting' })
    expect(await cli('sessions', 'send', id, 'plus tard')).toEqual({ id, status: 'queued' })
    await expect(cli('sessions', 'send', 'inconnue', 'x')).rejects.toMatchObject({ code: 1, stderr: /not_found/ })
  } finally {
    await app.close()
  }
})

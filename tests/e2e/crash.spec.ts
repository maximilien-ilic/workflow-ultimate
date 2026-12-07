import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, expect, type ElectronApplication, type Page } from '@playwright/test'
import { disableRendererCoreDump, electronOptions, test } from './electron-profile'

function isolatedProfile(profileDir: string) {
  const repo = join(profileDir, 'projet')
  const data = join(profileDir, 'data')
  mkdirSync(repo, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  return {
    repo,
    data,
    launch: (env: Record<string, string> = {}) => _electron.launch(electronOptions(profileDir, {
      SHELL: '/bin/bash',
      INPUTRC: '/dev/null',
      WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
      WU_FAKE_AGENT_SCENARIO: 'question',
      ...env,
    })),
  }
}

async function openProject(page: Page, repo: string) {
  const project = await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  await page.getByRole('button', { name: 'Terminal dans projet' }).click()
  const terminalId = (await page.locator('.terminal-host').getAttribute('data-terminal-id'))!
  await page.getByRole('button', { name: 'Claude Code dans projet' }).click()
  await expect(page.getByRole('tab', { name: /Claude Code · projet/ })).toContainText('attend une réponse')
  const [agent] = await page.evaluate(() => window.wu.invoke('agents:list', {}))
  return { project, terminalId, agent: agent! }
}

const send = (page: Page, id: string, data: string) =>
  page.evaluate(({ id, data }) => window.wu.invoke('terminal:write', { id, data }), { id, data })

function currentRenderer<T>(app: ElectronApplication, source: string): Promise<T> {
  return app.evaluate(({ BrowserWindow }, source) =>
    BrowserWindow.getAllWindows()[0]!.webContents.executeJavaScript(source) as Promise<T>,
  source)
}

async function crashAndWaitForReload(
  app: ElectronApplication,
  timeoutMs: number,
  expectedReason: 'crashed' | 'killed' = 'crashed',
): Promise<boolean> {
  if (expectedReason === 'crashed') await disableRendererCoreDump(app)

  return app.evaluate(({ BrowserWindow }, { timeoutMs, expectedReason }) => {
    const contents = BrowserWindow.getAllWindows()[0]!.webContents
    return new Promise<boolean>((resolve, reject) => {
      // La collecte du dump peut retarder cet événement. Playwright borne déjà le test entier.
      contents.once('render-process-gone', (_event, { reason }) => {
        if (reason !== expectedReason) {
          reject(new Error(`Fin inattendue du renderer : ${reason}`))
          return
        }
        const loaded = () => {
          clearTimeout(reloadTimeout)
          resolve(true)
        }
        const reloadTimeout = setTimeout(() => {
          contents.removeListener('did-finish-load', loaded)
          resolve(false)
        }, timeoutMs)
        contents.once('did-finish-load', loaded)
      })
      if (expectedReason === 'killed') {
        const pid = contents.getOSProcessId()
        if (pid <= 0) throw new Error('PID du renderer introuvable')
        process.kill(pid, 'SIGKILL')
      } else {
        contents.forcefullyCrashRenderer()
      }
    })
  }, { timeoutMs, expectedReason })
}

for (const reason of ['crashed', 'killed'] as const) {
  test(`après l’arrêt du renderer (${reason}), l’application restaure les terminaux et la session d’agent`, async ({ profileDir }) => {
    const profile = isolatedProfile(profileDir)
    const app = await profile.launch()
    try {
      const page = await app.firstWindow()
      const { terminalId, agent } = await openProject(page, profile.repo)
      await send(page, terminalId, 'echo prêt-$((4+3)); read x; echo reprise-$((x*2))\n')
      const attach = `window.wu.invoke('terminal:attach', { id: ${JSON.stringify(terminalId)} }).then((reply) => reply.data)`
      await expect.poll(() => currentRenderer<string>(app, attach)).toContain('prêt-7')

      await expect(crashAndWaitForReload(app, 8_000, reason)).resolves.toBe(true)
      await expect.poll(() => currentRenderer(app,
        "document.querySelector('[role=treeitem][aria-selected=true]')?.textContent?.includes('main')")).toBe(true)

      expect(await currentRenderer(app, "window.wu.invoke('agents:list', {})")).toEqual([
        expect.objectContaining({ id: agent.id, terminalId: agent.terminalId, state: 'waiting' }),
      ])
      expect(await currentRenderer(app, "window.wu.invoke('terminal:workspace', {})")).toMatchObject({
        livePanes: expect.arrayContaining([terminalId, agent.terminalId]),
      })
      expect(await currentRenderer<string>(app, attach)).toContain('prêt-7')
      const terminalText = `window.__wuTerminalText(${JSON.stringify(terminalId)})`
      await expect.poll(() => currentRenderer<string>(app, terminalText)).toContain('prêt-7')
      const writeAfterCrash = (id: string, data: string) =>
        currentRenderer(app, `window.wu.invoke('terminal:write', ${JSON.stringify({ id, data })})`)
      await writeAfterCrash(terminalId, '21\n')
      await writeAfterCrash(agent.terminalId!, 'oui\n')
      await expect.poll(() => currentRenderer<string>(app, attach)).toContain('reprise-42')
      await expect.poll(() => currentRenderer(app, "window.wu.invoke('agents:list', {})")).toEqual([
        expect.objectContaining({ id: agent.id, state: 'done' }),
      ])
    } finally {
      await app.close()
    }
  })
}

test('un second crash immédiat ne relance pas le renderer en boucle', async ({ profileDir }) => {
  const app = await isolatedProfile(profileDir).launch()
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('navigation', { name: 'Espaces de travail' })).toBeVisible()
    await expect(crashAndWaitForReload(app, 8_000)).resolves.toBe(true)
    await expect.poll(() => currentRenderer(app, 'document.querySelector("main")?.dataset.page'))
      .toBe('atelier')
    await expect(crashAndWaitForReload(app, 1_000)).resolves.toBe(false)
  } finally {
    await app.close()
  }
})

test('après un crash renderer, le panneau restaure le brouillon de PR', async ({ profileDir }) => {
  const profile = isolatedProfile(profileDir)
  execFileSync('git', [
    '-C', profile.repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.test',
    'commit', '--allow-empty', '-qm', 'Titre proposé', '-m', 'Description proposée',
  ])
  execFileSync('git', ['-C', profile.repo, 'remote', 'add', 'origin', 'https://github.com/example/projet.git'])
  const bin = join(profileDir, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$1 $2" in
  'repo view') echo '{"url":"https://github.com/example/projet"}' ;;
  'pr list') echo '[]' ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 })
  const app = await profile.launch({ PATH: bin + ':' + process.env.PATH })
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), profile.repo)
    await page.reload()
    const title = page.getByRole('textbox', { name: 'Titre de la PR' })
    const body = page.getByRole('textbox', { name: 'Description de la PR' })
    await expect(title).toHaveValue('Titre proposé')
    await expect(body).toHaveValue('Description proposée')
    await title.fill('Titre rédigé')
    await body.fill('Description rédigée')

    await expect(crashAndWaitForReload(app, 8_000)).resolves.toBe(true)
    await expect.poll(() => currentRenderer(app, `[
      document.querySelector('input[name="title"]')?.value,
      document.querySelector('textarea[name="body"]')?.value,
    ]`)).toEqual(['Titre rédigé', 'Description rédigée'])
  } finally {
    await app.close()
  }
})

test('après un crash du main, la relance restaure le projet, la session et le scrollback sauvegardé', async ({ profileDir }) => {
  const profile = isolatedProfile(profileDir)
  const app = await profile.launch()
  const main = app.process()
  let saved: Awaited<ReturnType<typeof openProject>>
  try {
    const page = await app.firstWindow()
    saved = await openProject(page, profile.repo)
    await send(page, saved.terminalId, 'echo avant-crash-$((6*7))\n')
    const snapshot = join(profile.data, 'workflow-ultimate/terminal-history', saved.terminalId + '.json')
    await expect.poll(
      () => existsSync(snapshot) ? readFileSync(snapshot, 'utf8') : '',
      { timeout: 12_000 },
    ).toContain('avant-crash-42')

    const exited = once(main, 'exit')
    expect(main.kill('SIGKILL')).toBe(true)
    expect(await exited).toEqual([null, 'SIGKILL'])
  } finally {
    if (main.exitCode === null && main.signalCode === null) await app.close()
  }

  const restarted = await profile.launch()
  try {
    const page = await restarted.firstWindow()
    await expect(page.getByRole('treeitem', { name: 'projet', exact: true })).toBeVisible()
    expect(await page.evaluate(() => window.wu.invoke('projects:list', {}))).toEqual([
      expect.objectContaining({ id: saved.project.id, path: profile.repo }),
    ])
    expect(await page.evaluate(() => window.wu.invoke('agents:list', {}))).toEqual([
      expect.objectContaining({ id: saved.agent.id, terminalId: null, cwd: profile.repo }),
    ])
    await expect.poll(() => currentRenderer<string>(restarted,
      `window.__wuTerminalText(${JSON.stringify(saved.terminalId)})`,
    )).toContain('avant-crash-42')
  } finally {
    await restarted.close()
  }
})

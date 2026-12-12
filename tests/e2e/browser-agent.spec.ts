import { execFile, execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { _electron, expect, type Page } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

const exec = promisify(execFile)
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

// shortcut: le runner Ubuntu de la CI ne peut pas initialiser le sandbox Chromium ; en local, le sandbox
// reste actif (AGENTS.md). Retirer le flag quand le runner le pourra.
const noSandbox = process.env['CI'] ? ['--no-sandbox'] : []

const FORM = `<title>Formulaire</title>
<label>Nom <input></label>
<button onclick="document.title = 'Envoyé ' + document.querySelector('input').value">Envoyer</button>`

type AxNode = { ref: number; role: string; name: string }

// Lance l'appli avec deux projets et un faux agent dans alpha ; la CLI est appelée avec la session de cet agent.
async function startAgent(profileDir: string) {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end(FORM)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  for (const name of ['alpha', 'beta']) execFileSync('git', ['init', '-q', join(profileDir, name)])

  // Le faux agent note sa session, puis attend : la CLI est appelée avec la même session.
  const agent = join(profileDir, 'agent')
  const sessionFile = join(profileDir, 'session')
  writeFileSync(agent, `#!/bin/sh\nprintf %s "$WU_SESSION_ID" > ${quote(sessionFile)}\nwhile true; do sleep 1; done\n`, { mode: 0o700 })
  const options = electronOptions(profileDir, { WU_CLAUDE_BIN: agent })
  const app = await _electron.launch(options)
  const close = async () => {
    await app.close()
    server.close()
  }
  const executable = await app.evaluate(() => process.execPath)
  const cliArgs = [...noSandbox, ...options.args.map((arg) => (arg.endsWith('.js') ? resolve(arg) : arg))]
  let sessionId = ''
  const cli = (...args: string[]) =>
    exec(executable, [...cliArgs, 'browser', ...args], { env: { ...options.env, WU_SESSION_ID: sessionId }, timeout: 30_000 })
  const json = async (...args: string[]) => JSON.parse((await cli(...args)).stdout)

  try {
    const page = await app.firstWindow()
    const [alpha, beta] = await Promise.all(['alpha', 'beta'].map((name) =>
      page.evaluate((path) => window.wu.invoke('projects:add', { path }), join(profileDir, name))))
    await page.reload()
    await page.getByRole('button', { name: 'Claude Code dans alpha' }).click()
    await expect.poll(() => (existsSync(sessionFile) ? readFileSync(sessionFile, 'utf8') : ''), { timeout: 30_000 }).not.toBe('')
    sessionId = readFileSync(sessionFile, 'utf8')
    return { app, page, origin, cli, json, alpha: alpha!, beta: beta!, close, server }
  } catch (error) {
    await close()
    throw error
  }
}

// Affiche le navigateur du worktree de l'agent, où s'ouvrent ses onglets.
async function showAgentBrowser(page: Page, worktree: string) {
  const spaces = page.getByRole('navigation', { name: 'Espaces de travail' })
  await spaces.getByRole('button', { name: 'Atelier' }).click()
  await page.getByRole('tree', { name: 'Projets et worktrees' }).locator(`[role="treeitem"][aria-level="2"][title="${worktree}"]`).click()
  await spaces.getByRole('button', { name: 'Navigateur' }).click()
  return page.getByRole('region', { name: 'Navigateur' })
}

test('un agent pilote par la CLI les onglets du navigateur de son projet, et seulement ceux-là', async ({ profileDir }) => {
  // Chaque appel de la CLI démarre un processus Electron.
  test.setTimeout(180_000)
  const { page, origin, cli, json, alpha, beta, close } = await startAgent(profileDir)
  try {
    // Un onglet de l'autre projet n'est ni listé ni pilotable.
    const foreignTab = crypto.randomUUID()
    await page.evaluate(({ tabId, projectId, url }) => window.wu.invoke('browser:open', { tabId, projectId, url }),
      { tabId: foreignTab, projectId: beta.id, url: `${origin}/beta` })
    await expect(cli('text', foreignTab)).rejects.toMatchObject({ code: 1, stderr: /not_found/ })
    await expect(cli('open', `${origin}/`, '--tab', foreignTab)).rejects.toMatchObject({ code: 1, stderr: /not_found/ })

    // Origines : serveurs locaux seulement, l'agent n'élargit pas la liste.
    await expect(cli('open', 'https://example.invalid/')).rejects.toMatchObject({ code: 1, stderr: /forbidden/ })
    const opened = await json('open', `${origin}/`)
    expect(opened).toEqual({ tabId: expect.any(String), url: `${origin}/`, title: 'Formulaire', loaded: true })
    const { tabId } = opened
    expect(await json('tabs')).toEqual([{ tabId, url: `${origin}/`, title: 'Formulaire' }])
    await expect(cli('open', 'https://example.invalid/', '--tab', tabId)).rejects.toMatchObject({ code: 1, stderr: /forbidden/ })

    // Lire l'arbre d'accessibilité, saisir, cliquer.
    const { nodes } = await json('snapshot', tabId) as { nodes: AxNode[] }
    const textbox = nodes.find((node) => node.role === 'textbox' && node.name === 'Nom')!
    const button = nodes.find((node) => node.role === 'button' && node.name === 'Envoyer')!
    expect(textbox && button).toBeTruthy()
    expect(await json('type', tabId, String(textbox.ref), 'Ada')).toBeNull()
    expect(await json('click', tabId, String(button.ref))).toBeNull()
    expect(await json('eval', tabId, 'document.title')).toEqual({ value: 'Envoyé Ada' })
    expect((await json('text', tabId)).text).toContain('Envoyer')
    await expect(cli('click', tabId, '999999')).rejects.toMatchObject({ code: 1, stderr: /not_found/ })

    // Eval limité : une boucle infinie est interrompue, la page répond encore.
    expect(await json('eval', tabId, 'while (true) {}')).toEqual({ exception: expect.stringContaining('Délai') })
    expect(await json('eval', tabId, '1 + 1')).toEqual({ value: 2 })

    // Capture dans le profil, lisible par l'utilisateur seul.
    const { path } = await json('screenshot', tabId)
    expect(path.startsWith(join(profileDir, 'profile'))).toBe(true)
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(readFileSync(path).subarray(1, 4).toString()).toBe('PNG')

    // L'onglet ouvert par l'agent apparaît dans le navigateur de son worktree.
    const tabs = (await showAgentBrowser(page, alpha.path)).getByRole('navigation', { name: 'Onglets du navigateur' })
    await expect(tabs.getByRole('button', { name: 'Envoyé Ada' })).toHaveAttribute('aria-pressed', 'true')
  } finally {
    await close()
  }
})

test('browser eval ne quitte pas les origines autorisées : la navigation est bloquée et signalée', async ({ profileDir }) => {
  test.setTimeout(120_000)
  const { page, origin, json, alpha, close } = await startAgent(profileDir)
  try {
    const { tabId } = await json('open', `${origin}/`)
    const browser = await showAgentBrowser(page, alpha.path)
    await json('eval', tabId, `location.href = 'https://example.invalid/'`)
    await expect(browser.getByRole('alert')).toContainText('Navigation bloquée vers https://example.invalid/')
    expect(await json('eval', tabId, 'location.href')).toEqual({ value: `${origin}/` })
    expect(await json('tabs')).toEqual([{ tabId, url: `${origin}/`, title: 'Formulaire' }])
  } finally {
    await close()
  }
})

test('browser eval n’ouvre aucune fenêtre avec window.open', async ({ profileDir }) => {
  test.setTimeout(120_000)
  const { app, origin, json, close } = await startAgent(profileDir)
  const contentsCount = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().length)
  try {
    const { tabId } = await json('open', `${origin}/`)
    const before = await contentsCount()
    expect(await json('eval', tabId, `window.open('${origin}/popup') === null`)).toEqual({ value: true })
    expect(await contentsCount()).toBe(before)
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
    expect(await json('tabs')).toEqual([{ tabId, url: `${origin}/`, title: 'Formulaire' }])
  } finally {
    await close()
  }
})


test('un échec de browser open est visible dans l’onglet créé par la CLI', async ({ profileDir }) => {
  const { page, origin, json, close, server } = await startAgent(profileDir)
  try {
    await new Promise<void>((done) => server.close(() => done()))
    const url = `${origin}/indisponible`
    const browser = await showAgentBrowser(page, join(profileDir, 'alpha'))
    expect(await json('open', url)).toMatchObject({ tabId: expect.any(String), loaded: false })
    await expect(browser.getByRole('button', { name: url })).toHaveAttribute('aria-pressed', 'true')
    await expect(browser.getByRole('alert')).toContainText(`Impossible de charger ${url}`)
    await expect(browser.getByRole('button', { name: 'Réessayer' })).toBeVisible()
  } finally {
    await close()
  }
})

import { execFile, execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { _electron, expect } from '@playwright/test'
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

test('un agent pilote par la CLI les onglets du navigateur de son projet, et seulement ceux-là', async ({ profileDir }) => {
  // Chaque appel de la CLI démarre un processus Electron.
  test.setTimeout(180_000)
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

    // Un onglet de l'autre projet n'est ni listé ni pilotable.
    const foreignTab = crypto.randomUUID()
    await page.evaluate(({ tabId, projectId, url }) => window.wu.invoke('browser:open', { tabId, projectId, url }),
      { tabId: foreignTab, projectId: beta!.id, url: `${origin}/beta` })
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
    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: 'Atelier' }).click()
    await page.getByRole('tree', { name: 'Projets et worktrees' })
      .locator(`[role="treeitem"][aria-level="2"][title="${alpha!.path}"]`).click()
    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: 'Navigateur' }).click()
    const tabs = page.getByRole('region', { name: 'Navigateur' }).getByRole('navigation', { name: 'Onglets du navigateur' })
    await expect(tabs.getByRole('button', { name: 'Envoyé Ada' })).toHaveAttribute('aria-pressed', 'true')
  } finally {
    await app.close()
    server.close()
  }
})

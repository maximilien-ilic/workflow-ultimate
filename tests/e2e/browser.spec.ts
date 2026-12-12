import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, join, resolve } from 'node:path'
import { _electron, expect, type ElectronApplication, type Page } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

// Exécute du JavaScript dans la vue web dont l'adresse commence par `prefix` (côté main).
function inView(app: ElectronApplication, prefix: string, code: string) {
  return app.evaluate(({ webContents }, [prefix, code]) => {
    const view = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(prefix!))
    if (!view) throw new Error(`aucune vue sur ${prefix}`)
    return view.executeJavaScript(code!) as Promise<unknown>
  }, [prefix, code])
}

// Vues web natives affichées par-dessus la fenêtre.
function visibleViews(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.contentView.children.filter((view) => view.getVisible()).length)
}

function nativeViews(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.contentView.children.length)
}

// Touche tapée dans la vue web, comme au clavier.
function typeInView(app: ElectronApplication, prefix: string, keyCode: string, modifiers: ('control' | 'shift')[] = []) {
  return app.evaluate(({ webContents }, { prefix, keyCode, modifiers }) => {
    const view = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(prefix))!
    view.focus()
    view.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    view.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }, { prefix, keyCode, modifiers })
}

async function openFromTerminal(page: Page, worktree: string, url: string) {
  await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: 'Atelier' }).click()
  const tree = page.getByRole('tree', { name: 'Projets et worktrees' })
  await tree.locator(`[role="treeitem"][aria-level="2"][title="${worktree}"]`).click()
  await page.getByRole('button', { name: /^Terminal dans / }).click()
  await expect(page.getByRole('textbox', { name: 'Terminal input' }).last()).toBeFocused()
  await page.keyboard.type(`echo "Local: ${url}"\n`)
  await page.getByRole('button', { name: `Ouvrir ${new URL(url).host} dans le navigateur` }).click()
}

test('le navigateur intégré ouvre les serveurs locaux dans des vues sandboxées, une session par projet', async ({ profileDir }) => {
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end(`<title>Page ${request.url}</title><p>ok</p>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  for (const name of ['alpha', 'beta']) execFileSync('git', ['init', '-q', join(profileDir, name)])
  const app = await _electron.launch(electronOptions(profileDir, { SHELL: '/bin/bash' }))
  try {
    const page = await app.firstWindow()
    for (const name of ['alpha', 'beta'])
      await page.evaluate((path) => window.wu.invoke('projects:add', { path }), join(profileDir, name))
    await page.reload()

    await openFromTerminal(page, join(profileDir, 'alpha'), `${origin}/alpha`)
    const browser = page.getByRole('region', { name: 'Navigateur' })
    const tabs = browser.getByRole('navigation', { name: 'Onglets du navigateur' })
    await expect(tabs.getByRole('button', { name: 'Page /alpha' })).toBeVisible()
    await expect(browser.getByRole('textbox', { name: 'Adresse' })).toHaveValue(`${origin}/alpha`)
    await expect.poll(() => visibleViews(app)).toBe(1)
    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: 'Atelier' }).click()
    await expect.poll(() => visibleViews(app)).toBe(0)
    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: 'Navigateur' }).click()
    await expect.poll(() => visibleViews(app)).toBe(1)

    // Vue sans Node ni preload, isolée et sandboxée.
    expect(await inView(app, `${origin}/alpha`, 'typeof require + typeof process + typeof window.wu'))
      .toBe('undefinedundefinedundefined')
    const preferences = await app.evaluate(({ webContents }, prefix) => {
      const view = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(prefix))!
      const { sandbox, contextIsolation, nodeIntegration } = view.getLastWebPreferences()!
      return { sandbox, contextIsolation, nodeIntegration }
    }, `${origin}/alpha`)
    expect(preferences).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false })

    // Popups, permissions et origines non ouvertes sont refusés.
    expect(await inView(app, `${origin}/alpha`, `window.open('${origin}/popup') === null`)).toBe(true)
    expect(await inView(app, `${origin}/alpha`, 'Notification.requestPermission()')).toBe('denied')
    await inView(app, `${origin}/alpha`, `location.href = 'https://example.invalid/'`)
    await expect(browser.getByRole('alert')).toContainText('Navigation bloquée vers https://example.invalid/')

    // Plusieurs onglets dans le même worktree.
    await browser.getByRole('button', { name: 'Nouvel onglet' }).click()
    await browser.getByRole('textbox', { name: 'Adresse' }).fill(`127.0.0.1:${new URL(origin).port}/deux`)
    await browser.getByRole('button', { name: 'Ouvrir', exact: true }).click()
    await expect(tabs.getByRole('button', { name: 'Page /deux' })).toHaveAttribute('aria-pressed', 'true')
    await expect(tabs.getByRole('button', { name: 'Page /alpha' })).toHaveAttribute('aria-pressed', 'false')

    // Même origine, autre projet : autre session, donc pas de cookie partagé.
    await inView(app, `${origin}/alpha`, `document.cookie = 'projet=alpha'`)
    await openFromTerminal(page, join(profileDir, 'beta'), `${origin}/beta`)
    await expect(tabs.getByRole('button', { name: 'Page /beta' })).toBeVisible()
    await expect(tabs.getByRole('button', { name: 'Page /alpha' })).toHaveCount(0)
    expect(await inView(app, `${origin}/beta`, 'document.cookie')).toBe('')
    expect(await inView(app, `${origin}/alpha`, 'document.cookie')).toBe('projet=alpha')

    await browser.getByRole('button', { name: 'Fermer l’onglet' }).click()
    await expect(tabs.getByRole('button', { name: 'Page /beta' })).toHaveCount(0)
    await expect.poll(() => app.evaluate(({ webContents }, prefix) =>
      webContents.getAllWebContents().some((contents) => contents.getURL().startsWith(prefix)), `${origin}/beta`)).toBe(false)
  } finally {
    await app.close()
    server.close()
  }
})

test('un serveur arrêté affiche son erreur et peut être rouvert dans le même onglet', async ({ profileDir }) => {
  let slowStarted = false
  let disconnect = false
  const server = createServer((request, response) => {
    if (request.url === '/lent') {
      slowStarted = true
      return
    }
    if (request.url === '/coupure' && disconnect) {
      response.destroy()
      return
    }
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end('<title>Serveur local</title>')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  const origin = `http://127.0.0.1:${port}`
  await new Promise<void>((done) => server.close(() => done()))
  const repo = join(profileDir, 'alpha')
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch(electronOptions(profileDir, { SHELL: '/bin/bash' }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await openFromTerminal(page, repo, `${origin}/`)
    const browser = page.getByRole('region', { name: 'Navigateur' })
    const address = browser.getByRole('textbox', { name: 'Adresse' })
    const alert = browser.getByRole('alert')
    const back = browser.getByRole('button', { name: 'Page précédente' })
    await expect(alert).toContainText(`Impossible de charger ${origin}/`)
    await expect(alert).toContainText('ERR_CONNECTION_REFUSED')
    await expect(address).toHaveValue(`${origin}/`)
    await expect(back).toBeDisabled()
    await expect(browser.getByRole('button', { name: 'Recharger' })).toBeDisabled()
    await expect.poll(() => visibleViews(app)).toBe(0)

    await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
    await browser.getByRole('button', { name: 'Réessayer' }).click()
    await expect(browser.getByRole('button', { name: 'Serveur local' })).toHaveAttribute('aria-pressed', 'true')
    await expect(alert).toHaveCount(0)
    await expect.poll(() => visibleViews(app)).toBe(1)

    const submit = async (path: string) => {
      await address.fill(`${origin}${path}`)
      await browser.getByRole('button', { name: 'Ouvrir', exact: true }).click()
    }
    await submit('/lent')
    await expect.poll(() => slowStarted).toBe(true)
    await expect(address).toHaveValue(`${origin}/`)
    await submit('/rapide')
    await expect(address).toHaveValue(`${origin}/rapide`)
    await expect(alert).toHaveCount(0)

    disconnect = true
    await submit('/coupure')
    await expect(alert).toContainText(`Impossible de charger ${origin}/coupure`)
    await expect(address).toHaveValue(`${origin}/coupure`)
    await expect(browser.getByRole('button', { name: 'Serveur local' })).toHaveCount(0)
    await back.click()
    await expect(address).toHaveValue(`${origin}/rapide`)
    await expect(alert).toHaveCount(0)
  } finally {
    await app.close()
    server.closeAllConnections()
    server.close()
  }
})

test('la saisie dans la barre d’adresse survit à la fin d’un chargement lent', async ({ profileDir }) => {
  let release: (() => void) | undefined
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8')
    if (request.url !== '/lent') return response.end('<title>Serveur local</title>')
    release = () => response.end('<title>Page lente</title>')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const repo = join(profileDir, 'alpha')
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch(electronOptions(profileDir, { SHELL: '/bin/bash' }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await openFromTerminal(page, repo, `${origin}/`)
    const browser = page.getByRole('region', { name: 'Navigateur' })
    const address = browser.getByRole('textbox', { name: 'Adresse' })
    await expect(browser.getByRole('button', { name: 'Serveur local' })).toBeVisible()
    await address.fill(`${origin}/lent`)
    await browser.getByRole('button', { name: 'Ouvrir', exact: true }).click()
    await expect.poll(() => release !== undefined).toBe(true)
    await address.fill(`${origin}/brouillon`)
    release?.()
    await expect(browser.getByRole('button', { name: 'Page lente' })).toBeVisible()
    await expect(address).toHaveValue(`${origin}/brouillon`)
    await expect(address).toBeFocused()
  } finally {
    await app.close()
    server.closeAllConnections()
    server.close()
  }
})

test('supprimer puis réajouter un projet ferme ses onglets et utilise une nouvelle session', async ({ profileDir }) => {
  const projectPath = join(profileDir, 'readded')
  execFileSync('git', ['init', '-q', projectPath])
  const app = await _electron.launch(electronOptions(profileDir, { SHELL: '/bin/bash' }))
  try {
    const page = await app.firstWindow()
    const oldProjectId = await page.evaluate(async (path) => {
      await window.wu.invoke('projects:add', { path })
      return (await window.wu.invoke('projects:list', {})).find((project) => project.path === path)!.id
    }, projectPath)
    const oldTabId = '123e4567-e89b-42d3-a456-426614174000'
    await page.evaluate(({ projectId, tabId }) => window.wu.invoke('browser:open', {
      projectId, tabId, url: 'http://localhost:3000/',
    }), { projectId: oldProjectId, tabId: oldTabId })
    await expect.poll(() => nativeViews(app)).toBe(1)
    const oldProfile = await app.evaluate(({ BrowserWindow }) =>
      (BrowserWindow.getAllWindows()[0]!.contentView.children[0] as Electron.WebContentsView).webContents.session.getStoragePath())
    await page.evaluate((id) => window.wu.invoke('projects:remove', { id }), oldProjectId)
    await expect.poll(() => nativeViews(app)).toBe(0)
    const newProjectId = await page.evaluate(async (path) => {
      await window.wu.invoke('projects:add', { path })
      return (await window.wu.invoke('projects:list', {})).find((project) => project.path === path)!.id
    }, projectPath)
    expect(newProjectId).not.toBe(oldProjectId)
    await page.evaluate(({ projectId, tabId }) => window.wu.invoke('browser:open', {
      projectId, tabId, url: 'http://localhost:3000/',
    }), { projectId: newProjectId, tabId: oldTabId })
    await expect.poll(() => nativeViews(app)).toBe(1)
    const newProfile = await app.evaluate(({ BrowserWindow }) =>
      (BrowserWindow.getAllWindows()[0]!.contentView.children[0] as Electron.WebContentsView).webContents.session.getStoragePath())
    expect(newProfile).not.toBe(oldProfile)
  } finally {
    await app.close()
  }
})

test('la palette passe par-dessus un onglet ouvert, et ses raccourcis marchent depuis la page web', async ({ profileDir }) => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end('<title>Locale</title><p>ok</p>')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const repo = join(profileDir, 'alpha')
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch(electronOptions(profileDir, { SHELL: '/bin/bash' }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await openFromTerminal(page, repo, `${origin}/`)
    await expect(page.getByRole('button', { name: 'Locale' })).toBeVisible()
    await expect.poll(() => visibleViews(app)).toBe(1)

    const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
    await page.getByRole('button', { name: /^Commandes/ }).click()
    await expect(palette).toBeVisible()
    await expect.poll(() => visibleViews(app)).toBe(0)
    await page.keyboard.press('Escape')
    await expect(palette).toBeHidden()
    await expect.poll(() => visibleViews(app)).toBe(1)

    // La page web a le focus : la palette et Échap reviennent quand même à l'appli.
    await inView(app, origin, `window.keys = []; addEventListener('keydown', (event) => keys.push(event.key))`)
    await typeInView(app, origin, 'P', ['control', 'shift'])
    await expect(palette).toBeVisible()
    await expect.poll(() => visibleViews(app)).toBe(0)
    expect(await inView(app, origin, 'window.keys')).toEqual([])
    await page.keyboard.press('Escape')
    await expect.poll(() => visibleViews(app)).toBe(1)
    await typeInView(app, origin, 'Escape')
    await expect(page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: 'Atelier' }))
      .toHaveAttribute('aria-current', 'page')
    await expect.poll(() => visibleViews(app)).toBe(0)
  } finally {
    await app.close()
    server.close()
  }
})

test('la page web garde les raccourcis non attribués, y compris après une personnalisation', async ({ profileDir }) => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end('<title>Raccourcis</title><input id="web-input">')
  })
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const repo = join(profileDir, 'alpha')
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch(electronOptions(profileDir, { SHELL: '/bin/bash' }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await openFromTerminal(page, repo, origin)
    await expect(page.getByRole('button', { name: 'Raccourcis', exact: true })).toBeVisible()

    await page.getByRole('button', { name: /^Commandes/ }).click()
    const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
    await palette.getByRole('combobox').fill('Basculer la barre latérale')
    await palette.getByRole('button', { name: 'Modifier le raccourci' }).click()
    await palette.getByRole('textbox', { name: 'Nouveau raccourci' }).fill('Ctrl+K')
    await palette.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(palette.getByRole('option')).toContainText('Ctrl+K')
    await page.keyboard.press('Escape')
    await expect.poll(() => visibleViews(app)).toBe(1)

    await inView(app, origin, `window.keys = []; addEventListener('keydown', (event) => keys.push(event.key.toLowerCase()))`)
    const sidebar = page.getByRole('button', { name: 'Barre latérale' })
    await expect(sidebar).toHaveAttribute('aria-pressed', 'true')
    await clickInView(app, origin, '#web-input')
    await typeInView(app, origin, 'K', ['control'])
    await expect(sidebar).toHaveAttribute('aria-pressed', 'false')
    expect(await inView(app, origin, 'window.keys')).toEqual([])

    await clickInView(app, origin, '#web-input')
    await expect.poll(() => inView(app, origin, 'document.hasFocus() && document.activeElement.id === "web-input"')).toBe(true)
    await typeInView(app, origin, 'B', ['control', 'shift'])
    await expect.poll(() => inView(app, origin, 'window.keys')).toEqual(['b'])
    expect(await inView(app, origin, 'document.hasFocus() && document.activeElement.id === "web-input"')).toBe(true)
    await expect(sidebar).toHaveAttribute('aria-pressed', 'false')
  } finally {
    await app.close()
    server.close()
  }
})

// Clic de souris dans la vue web, au centre du premier élément qui correspond au sélecteur.
async function clickInView(app: ElectronApplication, prefix: string, selector: string) {
  const { x, y } = await inView(app, prefix, `(() => {
    const box = document.querySelector('${selector}').getBoundingClientRect()
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }
  })()`) as { x: number; y: number }
  await app.evaluate(({ webContents }, { prefix, x, y }) => {
    const view = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(prefix))!
    view.sendInputEvent({ type: 'mouseMove', x, y })
    view.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
    view.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
  }, { prefix, x, y })
}

test('une note sur un élément de la page part à l’agent du worktree avec ref, sélecteur et capture', async ({ profileDir }) => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end(`<title>Note</title><button id="save" onclick="window.clicked = true"
      style="margin:40px;width:200px;height:60px;border:0;background:#ff0000">Enregistrer</button>`)
  })
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const repo = join(profileDir, 'alpha')
  execFileSync('git', ['init', '-q', repo])
  const agent = join(profileDir, 'agent')
  const received = join(profileDir, 'received.txt')
  const notify = `'${resolve('resources/wu-notify')}' claude-code`
  writeFileSync(agent, `#!/bin/sh
printf '\\033[?2004h'
${notify} session-ready
${notify} prompt-submitted
${notify} turn-finished
while IFS= read -r line; do
  printf '%s\\n' "$line" >> '${received}'
done
`, { mode: 0o700 })
  const app = await _electron.launch(electronOptions(profileDir, { SHELL: '/bin/bash', WU_CLAUDE_BIN: agent }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await openFromTerminal(page, repo, `${origin}/`)
    const browser = page.getByRole('region', { name: 'Navigateur' })
    const annotate = browser.getByRole('button', { name: 'Annoter un élément' })
    const form = browser.getByRole('form', { name: 'Note sur un élément' })
    await expect(browser.getByRole('button', { name: 'Note', exact: true })).toBeVisible()

    // Échap annule la sélection sans quitter le navigateur.
    await annotate.click()
    await expect(browser.getByRole('status')).toContainText('Cliquez un élément')
    await page.keyboard.press('Escape')
    await expect(annotate).toHaveAttribute('aria-pressed', 'false')
    await expect(browser).toBeVisible()
    await expect(form).toHaveCount(0)

    // L'agent est lancé depuis l'Atelier, puis le clic dans la page désigne l'élément sans l'activer.
    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: 'Atelier' }).click()
    await page.getByRole('button', { name: 'Claude Code dans alpha' }).click()
    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: 'Navigateur' }).click()
    await expect.poll(() => visibleViews(app)).toBe(1)
    await annotate.click()
    // L'inspecteur s'arme après le bouton : un clic parti trop tôt active encore la page, on le remet à zéro.
    await expect.poll(async () => {
      await inView(app, origin, 'window.clicked = false')
      await clickInView(app, origin, '#save')
      // La note met un instant à s'afficher : l'attendre avant tout nouveau clic.
      return form.waitFor({ timeout: 1_000 }).then(() => true, () => false)
    }).toBe(true)
    expect(await inView(app, origin, 'window.clicked === true')).toBe(false)
    await expect(form.locator('code')).toHaveText('#save')
    await form.getByRole('textbox', { name: 'Note' }).fill('Bouton trop criard')
    await browser.getByRole('button', { name: 'Nouvel onglet' }).click()
    await expect(form).toBeHidden()
    await browser.getByRole('textbox', { name: 'Adresse' }).fill(origin)
    await browser.getByRole('button', { name: 'Ouvrir' }).click()
    await expect.poll(() => visibleViews(app)).toBe(1)
    await browser.getByRole('button', { name: 'Annoter un élément' }).click()
    await expect(browser.getByRole('status')).toContainText('Une note est en cours')
    await browser.getByRole('navigation', { name: 'Onglets du navigateur' }).getByRole('button').first().click()
    await expect(form).toBeVisible()
    await expect(form.getByRole('textbox', { name: 'Note' })).toHaveValue('Bouton trop criard')
    await browser.getByRole('button', { name: 'Fermer l’onglet' }).click()
    await expect.poll(() => visibleViews(app)).toBe(1)
    await browser.getByRole('button', { name: 'Annoter un élément' }).click()
    await expect(browser.getByRole('status')).toContainText('Cliquez un élément')
    await clickInView(app, origin, '#save')
    await expect(form).toBeVisible()
    await expect.poll(() => form.getByRole('textbox', { name: 'Note' }).inputValue()).toBe('')
    await form.getByRole('textbox', { name: 'Note' }).fill('Bouton trop criard')
    await form.getByRole('button', { name: /^Envoyer à Claude Code/ }).click()
    await expect(browser.getByRole('status')).toContainText('Note envoyée')

    await expect.poll(() => { try { return readFileSync(received, 'utf8') } catch { return '' } }).toContain('texte : "Enregistrer"')
    const message = readFileSync(received, 'utf8')
    expect(message).toContain('Bouton trop criard')
    expect(message).toContain('sélecteur CSS : "#save"')
    expect(message).toMatch(/ref : \d+/)
    // La capture montre l'élément seul, sans le surlignage de l'inspecteur : un pixel de bord reste rouge (BGRA).
    const capture = /capture : (\S+\.png)/.exec(message)![1]!
    const shot = await app.evaluate(({ nativeImage }, path) => {
      const image = nativeImage.createFromPath(path)
      return { size: image.getSize(), pixel: [...image.crop({ x: 5, y: 5, width: 1, height: 1 }).toBitmap()] }
    }, capture)
    expect(shot).toEqual({ size: { width: 200, height: 60 }, pixel: [0, 0, 255, 255] })
    // Le brouillon de l'onglet fermé a perdu sa capture ; celle de la note envoyée reste seule dans le profil.
    const captures = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    await expect.poll(() => readdirSync(join(captures, 'browser-captures'))).toEqual([basename(capture)])

    // Un brouillon annulé perd sa capture ; celle de la note envoyée reste.
    await annotate.click()
    await expect(browser.getByRole('status')).toContainText('Cliquez un élément')
    await clickInView(app, origin, '#save')
    await expect(form).toBeVisible()
    await expect.poll(() => readdirSync(join(captures, 'browser-captures')).length).toBe(2)
    await form.getByRole('button', { name: 'Annuler' }).click()
    await expect(form).toHaveCount(0)
    await expect.poll(() => readdirSync(join(captures, 'browser-captures'))).toEqual([basename(capture)])
  } finally {
    await app.close()
    server.close()
  }
})

test('une note sur un élément se fait entièrement au clavier depuis la palette', async ({ profileDir }) => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end(`<title>Clavier</title><button id="first" onclick="window.clicked = true">Premier</button>
      <button id="save" onclick="window.clicked = true">Enregistrer</button>`)
  })
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const repo = join(profileDir, 'alpha')
  execFileSync('git', ['init', '-q', repo])
  const agent = join(profileDir, 'agent')
  const received = join(profileDir, 'received.txt')
  const notify = `'${resolve('resources/wu-notify')}' claude-code`
  writeFileSync(agent, `#!/bin/sh
printf '\\033[?2004h'
${notify} session-ready
${notify} prompt-submitted
${notify} turn-finished
while IFS= read -r line; do
  printf '%s\\n' "$line" >> '${received}'
done
`, { mode: 0o700 })
  const app = await _electron.launch(electronOptions(profileDir, { SHELL: '/bin/bash', WU_CLAUDE_BIN: agent }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    // Préparation à la souris : un agent ouvert, la page affichée. Le parcours d'annotation n'utilise que le clavier.
    await openFromTerminal(page, repo, `${origin}/`)
    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: 'Atelier' }).click()
    await page.getByRole('button', { name: 'Claude Code dans alpha' }).click()
    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: 'Navigateur' }).click()
    await expect.poll(() => visibleViews(app)).toBe(1)
    const browser = page.getByRole('region', { name: 'Navigateur' })
    const annotate = browser.getByRole('button', { name: 'Annoter un élément' })
    const form = browser.getByRole('form', { name: 'Note sur un élément' })
    const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
    const startFromPalette = async () => {
      await page.keyboard.press('Control+Shift+P')
      await page.keyboard.type('Annoter un élément')
      await page.keyboard.press('Enter')
      await expect(browser.getByRole('status')).toContainText('Tab')
      await expect(palette).toBeHidden()
    }

    // Échap annule la sélection et rend le focus au bouton d'annotation.
    await startFromPalette()
    await page.keyboard.press('Escape')
    await expect(annotate).toHaveAttribute('aria-pressed', 'false')
    await expect(annotate).toBeFocused()

    // Tab surligne les éléments, Maj+Tab revient en arrière, Entrée valide sans activer le bouton.
    await startFromPalette()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(form).toBeVisible()
    await expect(form.locator('code')).toHaveText('#save')
    expect(await inView(app, origin, 'window.clicked === true')).toBe(false)
    await expect(form.getByRole('textbox', { name: 'Note' })).toBeFocused()
    await page.keyboard.type('Bouton trop criard')
    await page.keyboard.press('Tab')
    await expect(form.getByRole('button', { name: /^Envoyer à Claude Code/ })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(browser.getByRole('status')).toContainText('Note envoyée')
    await expect.poll(() => { try { return readFileSync(received, 'utf8') } catch { return '' } }).toContain('Bouton trop criard')
    expect(readFileSync(received, 'utf8')).toContain('sélecteur CSS : "#save"')
  } finally {
    await app.close()
    server.close()
  }
})

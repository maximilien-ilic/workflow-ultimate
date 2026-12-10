import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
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

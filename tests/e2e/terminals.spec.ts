import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect, test, type Page } from '@playwright/test'
import { disableRendererCoreDump, electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-term-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

const launch = () =>
  _electron.launch(electronOptions(dir))

// Côté page : collecte la sortie d'un terminal dans window.__out et accuse réception.
const listen = (page: Page, id: string) =>
  page.evaluate((id) => {
    const w = window as unknown as { __out: string }
    w.__out = ''
    window.wu.onTerminalEvent((e) => {
      if (e.type !== 'data' || e.id !== id) return
      w.__out += e.data
      void window.wu.invoke('terminal:ack', { id, chars: e.data.length })
    })
  }, id)
const output = (page: Page) => page.evaluate(() => (window as unknown as { __out: string }).__out)

test('un terminal tourne dans le pty-host et survit au rechargement du renderer', async () => {
  const app = await launch()
  const page = await app.firstWindow()
  const id = crypto.randomUUID()
  await listen(page, id)
  await page.evaluate(({ id, cwd }) => window.wu.invoke('terminal:create', { id, cwd, cols: 80, rows: 24 }), {
    id,
    cwd: dir,
  })
  await page.evaluate(
    (id) => window.wu.invoke('terminal:write', { id, data: 'echo resultat-$((6*7))\n' }),
    id,
  )
  await expect.poll(() => output(page)).toContain('resultat-42')

  await page.reload()
  const replay = await page.evaluate(
    (id) => window.wu.invoke('terminal:attach', { id }).then((r) => r.data),
    id,
  )
  expect(replay).toContain('resultat-42')

  await listen(page, id)
  await page.evaluate((id) => window.wu.invoke('terminal:write', { id, data: 'echo encore-$((1+1))\n' }), id)
  await expect.poll(() => output(page)).toContain('encore-2')
  await app.close()
})

test('détecte un port TCP du terminal et ouvre son adresse locale', async () => {
  const repo = join(dir, 'projet')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', repo])
  const app = await launch()
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Terminal dans projet' }).click()
    const host = page.locator('.terminal-host').first()
    const id = (await host.getAttribute('data-terminal-id'))!
    await listen(page, id)
    await host.click()
    await page.keyboard.type(`node -e "const s=require('node:net').createServer();s.listen(0,'127.0.0.1',()=>console.log('PORT-'+s.address().port))"\n`)
    const text = () => output(page)
    await expect.poll(text).toMatch(/PORT-\d+/)
    const port = Number((await text()).match(/PORT-(\d+)/)?.[1])
    await expect.poll(() => page.evaluate((id) => window.wu.invoke('terminal:ports', { id }), id)).toContain(port)
    await expect(page.getByRole('button', { name: `Ouvrir localhost:${port}` })).toBeVisible()
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('shell:openUrl')
      ipcMain.handle('shell:openUrl', (_event, { url }: { url: string }) => {
        ;(globalThis as typeof globalThis & { openedUrl?: string }).openedUrl = url
      })
    })
    await page.getByRole('button', { name: `Ouvrir localhost:${port}` }).click()
    expect(await app.evaluate(() => (globalThis as typeof globalThis & { openedUrl?: string }).openedUrl)).toBe(`http://localhost:${port}`)
  } finally {
    await app.close()
  }
})

test('un shell survit au plantage forcé du renderer et sa sortie est réaffichée', async () => {
  const app = await launch()
  const page = await app.firstWindow()
  const id = crypto.randomUUID()
  await page.evaluate(({ id, cwd }) => window.wu.invoke('terminal:create', { id, cwd, cols: 80, rows: 24 }), {
    id,
    cwd: dir,
  })
  // Le shell attend une saisie : seul le MÊME shell, encore vivant après le plantage, pourra y répondre.
  // Les marqueurs attendus (pret-7, repris-42) n'apparaissent pas dans ce qui est tapé (écho du TTY).
  await page.evaluate(
    (id) =>
      window.wu.invoke('terminal:write', { id, data: 'echo pret-$((3+4)); read x; echo repris-$((x*2))\n' }),
    id,
  )
  await expect
    .poll(() => page.evaluate((id) => window.wu.invoke('terminal:attach', { id }).then((r) => r.data), id))
    .toContain('pret-7')

  await disableRendererCoreDump(app)
  // Plantage puis rechargement pilotés depuis le main : la page Playwright plantée n'est plus utilisable,
  // on interroge donc directement le nouveau renderer.
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]!.webContents
    return new Promise((resolve) => {
      contents.once('render-process-gone', () => {
        contents.once('did-finish-load', resolve)
        contents.reload()
      })
      contents.forcefullyCrashRenderer()
    })
  })
  const inRenderer = (code: string) =>
    app.evaluate(
      ({ BrowserWindow }, code) =>
        BrowserWindow.getAllWindows()[0]!.webContents.executeJavaScript(code) as Promise<string>,
      code,
    )
  const attach = `window.wu.invoke('terminal:attach', { id: ${JSON.stringify(id)} }).then((r) => r.data)`
  expect(await inRenderer(attach)).not.toContain('repris-42')
  await inRenderer(`window.wu.invoke('terminal:write', { id: ${JSON.stringify(id)}, data: '21\\n' })`)
  await expect.poll(() => inRenderer(attach), { timeout: 10_000 }).toContain('repris-42')
  await app.close()
})

test('un terminal inconnu ou un dossier invalide est refusé clairement', async () => {
  const app = await launch()
  const page = await app.firstWindow()
  const unknown = await page.evaluate(() =>
    window.wu.invoke('terminal:write', { id: crypto.randomUUID(), data: 'x' }).then(
      () => 'accepté',
      (e: Error) => e.message,
    ),
  )
  expect(unknown).toContain('inconnu')
  const relative = await page.evaluate(() =>
    window.wu.invoke('terminal:create', { id: crypto.randomUUID(), cwd: 'relatif', cols: 80, rows: 24 }).then(
      () => 'accepté',
      (e: Error) => e.message,
    ),
  )
  expect(relative).toContain('chemin absolu')
  // Un dossier absolu inexistant : le lancement échoue dans le pty-host, et create le dit (pas de faux succès).
  const missing = await page.evaluate(() =>
    window.wu
      .invoke('terminal:create', { id: crypto.randomUUID(), cwd: '/nexiste/pas', cols: 80, rows: 24 })
      .then(
        () => 'accepté',
        (e: Error) => e.message,
      ),
  )
  expect(missing).toContain('introuvable')
  await app.close()
})

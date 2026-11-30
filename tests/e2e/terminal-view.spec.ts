import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, test, type Page } from '@playwright/test'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-view-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

// xterm dessine en WebGL (canvas) : on lit le texte affiché via l'accesseur en lecture seule du renderer.
const screenOf = (page: Page, id: string) =>
  page.evaluate(
    (id) => (window as unknown as { __wuTerminalText?: (id: string) => string }).__wuTerminalText?.(id) ?? '',
    id,
  )

test('le raccourci ferme le volet dont un contrôle a le focus', async () => {
  const repo = join(dir, 'projet')
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch({
    args: ['out/main/index.js'],
    env: {
      ...process.env,
      HOME: dir,
      SHELL: '/bin/bash',
      XDG_DATA_HOME: join(dir, 'data'),
      XDG_CONFIG_HOME: join(dir, 'config'),
      WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
      FAKE_AGENT_SCENARIO: 'question',
    },
  })
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Claude Code dans projet' }).click()
    await expect(page.getByRole('tab', { name: /Claude Code · projet/ })).toContainText('attend une réponse')

    await page.keyboard.press('Control+Shift+D')
    const panes = page.locator('.terminal-pane')
    const shell = panes.nth(1)
    const input = shell.getByRole('textbox', { name: 'Terminal input' })
    await expect(input).toBeFocused()
    const shellId = (await shell.locator('.terminal-host').getAttribute('data-terminal-id'))!
    await page.keyboard.press('Control+Shift+F')
    const search = shell.getByRole('textbox', { name: 'Rechercher dans le terminal' })
    await expect(search).toBeFocused()

    const agent = panes.first()
    const close = agent.getByRole('button', { name: 'Fermer' })
    await close.focus()
    await expect(agent).toHaveAttribute('data-active', 'true')
    await expect(close).toBeFocused()
    await search.focus()
    await expect(shell).toHaveAttribute('data-active', 'true')
    await expect(search).toBeFocused()

    await close.focus()
    await page.keyboard.press('Control+Shift+W')
    await expect(page.getByRole('region', { name: 'Agent Claude Code' })).toHaveCount(0)
    await expect(panes).toHaveCount(1)
    await expect(page.getByRole('textbox', { name: 'Terminal input' })).toBeFocused()
    await page.keyboard.type('echo volet-$((6*7))\n')
    await expect.poll(() => screenOf(page, shellId)).toMatch(/^volet-42$/m)
  } finally {
    await app.close()
  }
})

test('restaure les volets, leur historique borné et le dossier courant après arrêt complet', async () => {
  const repo = join(dir, 'projet')
  const subfolder = join(repo, 'sous-dossier')
  mkdirSync(subfolder, { recursive: true })
  execFileSync('git', ['init', '-q', repo])
  const launch = () =>
    _electron.launch({
      args: ['out/main/index.js'],
      env: {
        ...process.env,
        HOME: dir,
        SHELL: '/bin/bash',
        INPUTRC: '/dev/null',
        XDG_DATA_HOME: join(dir, 'data'),
        XDG_CONFIG_HOME: join(dir, 'config'),
      },
    })
  const snapshots = join(dir, 'data', 'workflow-ultimate', 'terminal-history')
  let first: string
  let second: string
  const app = await launch()
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    const openTerminal = page.getByRole('button', { name: 'Terminal dans projet' })
    await expect(openTerminal).toBeVisible()
    expect(await page.evaluate(() => '__wuTerminalText' in window)).toBe(false)
    await openTerminal.click()
    const hosts = page.locator('.terminal-host')
    first = (await hosts.first().getAttribute('data-terminal-id'))!
    await hosts.first().click()
    await page.keyboard.type('cd sous-dossier; seq 1 10100; export WU_OLD_SHELL=yes\n')
    await expect.poll(() => screenOf(page, first)).toMatch(/^10100$/m)

    const snapshot = join(snapshots, `${first}.json`)
    await expect
      .poll(() => (existsSync(snapshot) ? readFileSync(snapshot, 'utf8') : ''), { timeout: 12_000 })
      .toContain('10100')
    expect(statSync(snapshot).mode & 0o777).toBe(0o600)

    await page.keyboard.press('Control+Shift+D')
    await expect(hosts).toHaveCount(2)
    second = (await hosts.last().getAttribute('data-terminal-id'))!
    await hosts.last().click()
    await page.keyboard.type('echo sortie-$((7*6))\n')
    await expect.poll(() => screenOf(page, second)).toMatch(/^sortie-42$/m)
  } finally {
    await app.close()
  }

  const restarted = await launch()
  try {
    const page = await restarted.firstWindow()
    await expect(page.locator('.terminal-host')).toHaveCount(2)
    await expect.poll(() => screenOf(page, first)).toContain('session restaurée')
    const history = await screenOf(page, first)
    expect(history).toMatch(/^10100$/m)
    expect(history).not.toMatch(/^1$/m)
    expect(history.match(/^\d+$/gm)!.length).toBeLessThanOrEqual(10_000)
    await expect.poll(() => screenOf(page, second)).toMatch(/^sortie-42$/m)
    await page.locator(`[data-terminal-id="${first}"]`).click()
    await page.keyboard.type('pwd; echo nouveau-${WU_OLD_SHELL:-shell}\n')
    await expect.poll(() => screenOf(page, first)).toMatch(/^nouveau-shell$/m)
    expect((await screenOf(page, first)).split('\n')).toContain(subfolder)
    await page.reload()
    await expect.poll(() => screenOf(page, first)).toMatch(/^nouveau-shell$/m)
    expect((await screenOf(page, first)).match(/session restaurée/g)).toHaveLength(1)
    expect((await screenOf(page, first)).match(/^10100$/gm)).toHaveLength(1)
    await page.locator(`[data-terminal-id="${first}"]`).click()
    await page.keyboard.press('Control+Shift+W')
    await expect.poll(() => existsSync(join(snapshots, `${first}.json`))).toBe(false)
    await expect(page.locator('.terminal-host')).toHaveCount(1)
  } finally {
    await restarted.close()
  }
})

test('ouvrir un terminal, y taper, le découper, survivre au rechargement, fermer un volet', async () => {
  const repo = join(dir, 'mon-projet')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch({
    args: ['out/main/index.js'],
    env: {
      ...process.env,
      HOME: dir,
      SHELL: '/bin/bash',
      INPUTRC: '/dev/null',
      XDG_DATA_HOME: join(dir, 'data'),
      XDG_CONFIG_HOME: join(dir, 'config'),
    },
  })
  const page = await app.firstWindow()
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()

  await page.getByRole('button', { name: 'Terminal dans mon-projet' }).click()
  const hosts = page.locator('.terminal-host')
  await expect(hosts).toHaveCount(1)
  const first = (await hosts.first().getAttribute('data-terminal-id'))!
  await hosts.first().click()
  await page.keyboard.type('echo texte à effacer')
  await page.keyboard.press('Home')
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
  await expect(palette).toBeHidden()
  await page.keyboard.type('echo coupe-$((3*7))\n')
  await expect.poll(() => screenOf(page, first)).toMatch(/^coupe-21$/m)
  await page.keyboard.press('Control+Shift+p')
  await expect(palette).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(hosts.first().getByRole('textbox', { name: 'Terminal input' })).toBeFocused()
  await page.keyboard.type('echo clavier-$((2*21))\n')
  await expect.poll(() => screenOf(page, first)).toContain('clavier-42')

  const screen = await hosts.first().locator('.xterm-screen').elementHandle()
  await page.keyboard.press('Control+Shift+K')
  await expect(page.getByRole('region', { name: 'Tableau de tâches' })).toBeVisible()
  await expect(hosts.first()).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(hosts.first().getByRole('textbox', { name: 'Terminal input' })).toBeFocused()
  expect(await screen!.evaluate((element) => {
    if (!element.isConnected) return false
    for (let parent: Element | null = element; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent)
      if (style.filter !== 'none' || style.backdropFilter !== 'none') return false
    }
    return true
  })).toBe(true)

  // Le split remonte le premier volet : il doit garder son historique et son shell (pas de second create).
  await page.keyboard.press('Control+Shift+D')
  await expect(hosts).toHaveCount(2)
  await expect.poll(() => screenOf(page, first)).toContain('clavier-42')
  await page.locator(`[data-terminal-id="${first}"]`).click()
  await page.keyboard.type('echo encore-$((5*5))\n')
  await expect.poll(() => screenOf(page, first)).toContain('encore-25')
  expect(await screenOf(page, first)).not.toContain('déjà ouvert')

  // Rechargement en plein flux : chaque ligne apparaît une fois, dans l'ordre.
  await page.keyboard.type('for i in $(seq 1 300); do echo ligne-$i; sleep 0.004; done; echo fin-$((2+2))\n')
  await expect.poll(() => screenOf(page, first)).toContain('ligne-40')
  await page.reload()
  await expect(hosts).toHaveCount(2)
  await expect.poll(() => screenOf(page, first), { timeout: 10_000 }).toContain('fin-4')
  const numbers = [...(await screenOf(page, first)).matchAll(/^ligne-(\d+)$/gm)].map((m) => Number(m[1]))
  expect(numbers).toEqual(Array.from({ length: 300 }, (_, i) => i + 1))

  // Fermer un volet termine son shell et libère tout : il devient inconnu pour le main.
  await page.locator(`[data-terminal-id="${first}"]`).click()
  await page.keyboard.press('Control+Shift+W')
  await expect(hosts).toHaveCount(1)
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          window.wu.invoke('terminal:attach', { id }).then(
            () => 'présent',
            (e: Error) => e.message,
          ),
        first,
      ),
    )
    .toContain('inconnu')
  await app.close()
})

test('un collage plus long que la borne du canal arrive entier, dans l’ordre', async () => {
  const repo = join(dir, 'collage')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch({
    args: ['out/main/index.js'],
    env: { ...process.env, XDG_DATA_HOME: join(dir, 'data'), XDG_CONFIG_HOME: join(dir, 'config') },
  })
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Terminal dans collage' }).click()
    const host = page.locator('.terminal-host').first()
    const id = (await host.getAttribute('data-terminal-id'))!
    await host.click()
    // Mode non canonique : sinon le TTY Linux tronque toute ligne au-delà de 4 096 caractères.
    await page.keyboard.type('stty -icanon -echo; echo pret-$((1+1)); head -c 70000 | wc -c; stty sane\n')
    // Coller seulement quand head lit déjà : sinon le collage arrive dans l'éditeur de ligne du shell.
    await expect.poll(() => screenOf(page, id)).toMatch(/^pret-2$/m)
    // Le navigateur ne doit pas coller une seconde fois après le gestionnaire xterm.
    const shortcut = await page.evaluateHandle(() => {
      const { promise, resolve } = Promise.withResolvers<boolean>()
      document.addEventListener('keydown', function onKeyDown(event) {
        if (!event.ctrlKey || !event.shiftKey || event.code !== 'KeyV') return
        document.removeEventListener('keydown', onKeyDown)
        resolve(event.defaultPrevented)
      })
      return { handled: promise }
    })
    // 70 000 caractères : au-delà de la borne de 65 536 du canal terminal:write, il faut découper.
    await app.evaluate(({ clipboard }) => clipboard.writeText('x'.repeat(70000)), undefined)
    await page.keyboard.press('Control+Shift+V')
    expect(await shortcut.evaluate(({ handled }) => handled)).toBe(true)
    await expect.poll(() => screenOf(page, id), { timeout: 15_000 }).toMatch(/^70000$/m)
  } finally {
    await app.close()
  }
})

test('un split pendant un collage ne laisse pas la frappe suivante doubler le collage', async () => {
  const repo = join(dir, 'split-collage')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch({
    args: ['out/main/index.js'],
    env: { ...process.env, XDG_DATA_HOME: join(dir, 'data'), XDG_CONFIG_HOME: join(dir, 'config') },
  })
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Terminal dans split-collage' }).click()

    const hosts = page.locator('.terminal-host')
    const id = (await hosts.first().getAttribute('data-terminal-id'))!
    const originalHost = page.locator(`[data-terminal-id="${id}"]`)
    const input = originalHost.getByRole('textbox', { name: 'Terminal input' })
    const originalInput = await input.elementHandle()

    const writes = await app.evaluateHandle(({ BrowserWindow }, terminalId) => {
      const contents = BrowserWindow.getAllWindows()[0]!.webContents
      const received: string[] = []
      const firstWrite = Promise.withResolvers<void>()
      contents.ipc.handle('terminal:write', async (_event, request: { id: string; data: string }) => {
        if (request.id === terminalId && (request.data.includes('x') || request.data === 'y')) {
          received.push(request.data === 'y' ? 'frappe' : 'collage')
          if (received.length === 1) await firstWrite.promise
        }
        return null
      })
      return { received, release: firstWrite.resolve }
    }, id)
    const writeOrder = () => writes.evaluate(({ received }) => received)

    const pasteLength = 70_000
    await input.evaluate((element, text) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', text)
      element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }))
    }, 'x'.repeat(pasteLength))
    await expect.poll(writeOrder).toEqual(['collage'])
    await input.press('Control+Shift+D')
    await expect(hosts).toHaveCount(2)
    await expect.poll(() => originalInput.evaluate((element) => element.isConnected)).toBe(false)

    await input.press('y')
    // Ce tour IPC s'assure que toute frappe déjà transmise a atteint le main avant de le débloquer.
    await page.evaluate(() => window.wu.invoke('app:info', {}))
    await writes.evaluate(({ release }) => release())
    await expect.poll(writeOrder).toEqual(['collage', 'collage', 'frappe'])
  } finally {
    await app.close()
  }
})

test('redimensionne le PTY du volet existant après un split', async () => {
  const repo = join(dir, 'taille-pty')
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch({
    args: ['out/main/index.js'],
    env: {
      ...process.env,
      HOME: dir,
      SHELL: '/bin/bash',
      INPUTRC: '/dev/null',
      XDG_DATA_HOME: join(dir, 'data'),
      XDG_CONFIG_HOME: join(dir, 'config'),
    },
  })
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Terminal dans taille-pty' }).click()
    const hosts = page.locator('.terminal-host')
    await expect(hosts).toHaveCount(1)
    const first = (await hosts.first().getAttribute('data-terminal-id'))!
    const reportSize = (phase: string) =>
      page.evaluate(
        ({ id, phase }) => window.wu.invoke('terminal:write', {
          id,
          data: `printf '%s %s\\n' "${phase}" "$(stty size)"\n`,
        }),
        { id: first, phase },
      )
    await reportSize('avant')
    await expect.poll(() => screenOf(page, first)).toMatch(/^avant \d+ \d+$/m)
    const beforeCols = Number((await screenOf(page, first)).match(/^avant \d+ (\d+)$/m)![1])

    await page.keyboard.press('Control+Shift+D')
    await expect(hosts).toHaveCount(2)
    await expect.poll(() => screenOf(page, first)).toMatch(/^avant \d+ \d+$/m)
    await reportSize('apres')
    await expect.poll(() => screenOf(page, first)).toMatch(/^apres \d+ \d+$/m)
    const afterCols = Number((await screenOf(page, first)).match(/^apres \d+ (\d+)$/m)![1])
    expect(afterCols).toBeLessThan(beforeCols)
  } finally {
    await app.close()
  }
})

test('retente le redimensionnement du PTY après un rejet sans changement de taille', async () => {
  const repo = join(dir, 'avec-pty')
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch({
    args: ['out/main/index.js'],
    env: { ...process.env, XDG_DATA_HOME: join(dir, 'data'), XDG_CONFIG_HOME: join(dir, 'config') },
  })
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Terminal dans avec-pty' }).click()
    const host = page.locator('.terminal-host')
    const id = (await host.getAttribute('data-terminal-id'))!
    await host.click()
    await page.keyboard.type('echo pret-$((6*7))\n')
    await expect.poll(() => screenOf(page, id)).toMatch(/^pret-42$/m)

    const resizeLog = join(dir, 'resize.log')
    await app.evaluate(({ ipcMain }, log) => {
      const { appendFileSync } = process.getBuiltinModule('node:fs')!
      let first = true
      ipcMain.removeHandler('terminal:resize')
      ipcMain.handle('terminal:resize', (_event, size: { id: string; cols: number; rows: number }) => {
        appendFileSync(log, JSON.stringify(size) + '\n')
        if (first) {
          first = false
          throw new Error('échec transitoire')
        }
        return null
      })
    }, resizeLog)

    await page.reload()
    await expect(host).toHaveCount(1)
    const requests = () => existsSync(resizeLog)
      ? readFileSync(resizeLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
      : []
    await expect.poll(requests).toHaveLength(2)
    const [first, retry] = requests()
    expect(first).toEqual({ id, cols: expect.any(Number), rows: expect.any(Number) })
    expect(retry).toEqual(first)
  } finally {
    await app.close()
  }
})

for (const entry of ['palette', 'raccourci'] as const) {
  test(`Nouveau terminal par ${entry} utilise le worktree sélectionné puis l’onglet actif`, async () => {
    const repo = join(dir, 'projet')
    const branch = 'branche'
    const worktreePath = join(dir, 'worktree')
    execFileSync('git', ['init', '-q', '-b', 'main', repo])
    execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
      'commit', '--allow-empty', '-qm', 'Initial'])
    execFileSync('git', ['-C', repo, 'worktree', 'add', '-qb', branch, worktreePath])
    const app = await _electron.launch({
      args: ['out/main/index.js'],
      env: {
        ...process.env,
        HOME: dir,
        SHELL: '/bin/bash',
        INPUTRC: '/dev/null',
        XDG_DATA_HOME: join(dir, 'data'),
        XDG_CONFIG_HOME: join(dir, 'config'),
        WU_EXPECTED_CWD: worktreePath,
      },
    })
    try {
      const page = await app.firstWindow()
      await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
      await page.reload()

      const tree = page.getByRole('tree', { name: 'Projets et worktrees' })
      const worktree = tree.getByRole('treeitem', { name: branch, exact: true })
      await worktree.click()
      await expect(worktree).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByText('Aucun terminal ouvert.')).toBeVisible()

      async function openTerminal() {
        if (entry === 'raccourci') {
          await page.keyboard.press('Control+Shift+T')
          return
        }
        await page.keyboard.press('Control+Shift+P')
        const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
        const search = palette.getByRole('combobox')
        await search.fill('Nouveau terminal')
        await expect(palette.getByRole('option', { selected: true })).toContainText('Nouveau terminal')
        await search.press('Enter')
        await expect(palette).toBeHidden()
      }

      const terminals = page.getByRole('region', { name: 'Terminaux', exact: true })
      const tabs = terminals.getByRole('tab')
      async function expectShell(count: number) {
        await expect(tabs).toHaveCount(count)
        await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
        const panel = terminals.getByRole('tabpanel')
        const id = (await panel.locator('.terminal-host').getAttribute('data-terminal-id'))!
        const input = panel.getByRole('textbox', { name: 'Terminal input' })
        await expect(input).toBeFocused()
        await page.keyboard.type('test "$PWD" = "$WU_EXPECTED_CWD" && echo dossier-verifie\n')
        await expect.poll(() => screenOf(page, id)).toMatch(/^dossier-verifie$/m)
      }

      await openTerminal()
      await expectShell(1)
      const main = tree.getByRole('treeitem', { name: 'main', exact: true })
      await main.click()
      await expect(main).toHaveAttribute('aria-selected', 'true')
      await openTerminal()
      await expectShell(2)
    } finally {
      await app.close()
    }
  })
}

test('le raccourci de nouvel onglet se modifie depuis la palette et fonctionne dans xterm', async () => {
  const repo = join(dir, 'raccourci-terminal')
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch({
    args: ['out/main/index.js', `--user-data-dir=${join(dir, 'profile')}`],
    env: { ...process.env, XDG_DATA_HOME: join(dir, 'data'), XDG_CONFIG_HOME: join(dir, 'config') },
  })
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Terminal dans raccourci-terminal' }).click()
    const tabs = page.getByRole('tablist', { name: 'Onglets de terminaux' }).getByRole('tab')
    const terminal = page.getByRole('textbox', { name: 'Terminal input' })
    await expect(terminal).toBeFocused()
    await page.keyboard.press('Control+Shift+p')
    const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
    await palette.getByRole('combobox').fill('Nouveau terminal')
    await expect(palette.getByRole('option', { selected: true })).toContainText('Ctrl+Shift+T')
    await palette.getByRole('button', { name: 'Modifier le raccourci' }).click()
    await palette.getByRole('textbox', { name: 'Nouveau raccourci' }).fill('Ctrl+Shift+U')
    await palette.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(palette.getByRole('option', { selected: true })).toContainText('Ctrl+Shift+U')
    await page.keyboard.press('Escape')
    await expect(terminal).toBeFocused()

    await page.keyboard.press('Control+Shift+t')
    await expect(tabs).toHaveCount(1)
    await page.keyboard.press('Control+Shift+u')
    await expect(tabs).toHaveCount(2)
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Alt+1')
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
  } finally {
    await app.close()
  }
})

test('le terminal s’ouvre sans violation CSP', async () => {
  const repo = join(dir, 'projet')
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch({
    args: ['out/main/index.js'],
    env: {
      ...process.env,
      HOME: dir,
      SHELL: '/bin/bash',
      XDG_DATA_HOME: join(dir, 'data'),
      XDG_CONFIG_HOME: join(dir, 'config'),
    },
  })
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    const violations = await page.evaluateHandle(() => {
      const messages: string[] = []
      document.addEventListener('securitypolicyviolation', (event) => {
        messages.push(`${event.effectiveDirective}: ${event.blockedURI}`)
      })
      return messages
    })

    await page.getByRole('button', { name: 'Terminal dans projet' }).click()
    const terminal = page.locator('.terminal-host')
    await terminal.click()
    const id = (await terminal.getAttribute('data-terminal-id'))!
    await page.keyboard.type('echo demarrage-$((6*7))\n')
    await expect.poll(() => screenOf(page, id)).toMatch(/^demarrage-42$/m)
    expect(await violations.jsonValue()).toEqual([])

    // Un PNG rouge de 2 × 2 pixels envoyé par OSC 1337.
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg=='
    const size = Buffer.from(png, 'base64').length
    await page.keyboard.type(`printf '\\033]1337;File=size=${size};inline=1:${png}\\007'; echo image-$((6*7))\n`)
    await expect.poll(() => screenOf(page, id)).toMatch(/^image-42$/m)
    await expect(terminal.locator('canvas.xterm-image-layer')).toHaveCount(0)
    expect(await violations.jsonValue()).toEqual([])
  } finally {
    await app.close()
  }
})

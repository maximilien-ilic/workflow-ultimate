import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, test, type Page } from '@playwright/test'
import { electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-agent-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

// Un CLI tiers « gemini » de test, dans un projet prêt à le lancer depuis la palette.
async function openWithOtherCli(script: string) {
  const repo = join(dir, 'proj')
  const bin = join(dir, 'bin')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', repo])
  mkdirSync(bin)
  const cli = join(bin, 'gemini')
  writeFileSync(cli, `#!/bin/sh\n${script}\n`)
  chmodSync(cli, 0o755)
  const app = await _electron.launch(electronOptions(dir, {
    PATH: `${bin}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}`,
  }))
  const page = await app.firstWindow()
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  await page.getByRole('treeitem', { name: 'master', exact: true }).click()
  return { app, page, cli }
}

async function launchFromPalette(page: Page, cli: string) {
  await page.keyboard.press('Control+Shift+P')
  const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
  const search = palette.getByRole('combobox')
  await search.fill('Lancer gemini')
  await expect(palette.getByRole('option', { selected: true })).toContainText(cli)
  await search.press('Enter')
}

// Texte du volet, une fois son onglet ouvert.
async function otherCliText(page: Page, cli: string) {
  await expect(page.getByRole('tab').filter({ hasText: cli })).toBeVisible()
  const terminalId = await page.locator('.terminal-host').getAttribute('data-terminal-id')
  return () => page.evaluate((id) =>
    (window as unknown as { __wuTerminalText: (terminalId: string) => string }).__wuTerminalText(id!), terminalId)
}

// La sortie du CLI, puis son code, écrit une seule fois.
async function expectEndAfter(text: () => Promise<string>, lastOutput: string, code: number) {
  const end = `processus terminé, code ${code}`
  await expect.poll(text).toContain(end)
  const screen = await text()
  expect(screen.split('processus terminé')).toHaveLength(2)
  expect(screen).toContain(lastOutput)
  expect(screen.indexOf(lastOutput)).toBeLessThan(screen.indexOf(end))
}

test('détecte un CLI tiers, le lance dans un terminal et affiche sa fin', async () => {
  const { app, page, cli } = await openWithOtherCli('echo OTHER_CLI_RUNNING\nsleep 2\necho OTHER_CLI_FINISHED')
  try {
    const available = await page.evaluate(() => window.wu.invoke('agents:availableCli', {}))
    expect(available).toContainEqual({ id: 'gemini', command: cli })
    await launchFromPalette(page, cli)
    const terminalText = await otherCliText(page, cli)
    await expect.poll(terminalText).toContain('OTHER_CLI_RUNNING')
    await expectEndAfter(terminalText, 'OTHER_CLI_FINISHED', 0)
  } finally {
    await app.close()
  }
})

test('affiche la sortie et le code d’un CLI terminé avant le rattachement du volet', async () => {
  const { app, page, cli } = await openWithOtherCli('echo OTHER_CLI_FAILED\nexit 7')
  try {
    // La réponse du lancement est retenue : l'onglet ne s'ouvre qu'après la sortie reçue par le renderer.
    await app.evaluate(({ ipcMain }) => {
      type Handler = (...args: unknown[]) => unknown
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers
      const launch = handlers.get('agents:launchCli')!
      const released = new Promise<void>((release) => Object.assign(globalThis, { releaseLaunch: release }))
      handlers.set('agents:launchCli', async (...args) => {
        const reply = await launch(...args)
        await released
        return reply
      })
    })
    await page.evaluate(() => {
      const exits: number[] = []
      Object.assign(window, { exits })
      window.wu.onTerminalEvent((event) => { if (event.type === 'exit') exits.push(event.exitCode) })
    })
    await launchFromPalette(page, cli)
    await expect.poll(() => page.evaluate(() => (window as unknown as { exits: number[] }).exits)).toEqual([7])
    await expect(page.locator('.terminal-host')).toHaveCount(0)
    await app.evaluate(() => (globalThis as unknown as { releaseLaunch: () => void }).releaseLaunch())
    await expectEndAfter(await otherCliText(page, cli), 'OTHER_CLI_FAILED', 7)
  } finally {
    await app.close()
  }
})

test("un agent lancé depuis un projet remonte ses états jusqu'à l'onglet", async () => {
  const repo = join(dir, 'proj')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', repo])

  // Le faux agent remplace `claude` : mêmes événements que les vrais hooks, via wu-notify et le socket.
  const app = await _electron.launch(electronOptions(dir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
    WU_FAKE_AGENT_SCENARIO: 'question',
  }))
  const page = await app.firstWindow()
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()

  await page.getByRole('button', { name: 'Claude Code dans proj' }).click()
  const tab = page.getByRole('tab', { name: /Claude Code · proj/ })
  await expect(tab).toContainText('attend une réponse')

  await page.locator('.terminal-host').first().click()
  await page.keyboard.type('oui\n')
  await expect(tab).toContainText('terminé')

  const sessions = await page.evaluate(() => window.wu.invoke('agents:list', {}))
  expect(sessions).toHaveLength(1)
  expect(sessions[0]).toMatchObject({ agent: 'claude-code', cwd: repo, state: 'done' })

  // En-tête de l'agent : état lisible, puis « Reprendre » une fois le processus terminé.
  const header = page.getByRole('region', { name: 'Agent Claude Code' })
  await expect(header.locator('strong + [role="status"]')).toContainText('terminé')
  const duration = header.getByText(/^\d+ min \d+ s$/)
  await expect(duration).toBeVisible()
  const displayedDuration = await duration.innerText()
  await expect(duration).not.toHaveText(displayedDuration)
  const status = header.getByRole('status')
  await expect(status).toHaveText(/terminé/)
  const viewport = page.locator('.terminal-host .xterm-scrollable-element')
  await expect(viewport).toHaveCSS('background-color', 'rgba(255, 250, 251, 0)')
  await expect(status.locator('[aria-hidden="true"]')).toHaveCSS('color', 'rgb(20, 107, 79)')
  await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
  await page.getByRole('button', { name: 'Lac Rouge, nuit', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(status.locator('[aria-hidden="true"]')).toHaveCSS('color', 'rgb(126, 220, 180)')
  await expect(viewport).toHaveCSS('background-color', 'rgba(25, 14, 23, 0)')
  // Après un rechargement, l'en-tête restauré est réconcilié avec le main : l'agent est fini, donc « Reprendre ».
  await page.reload()
  await expect(header.getByRole('button', { name: 'Reprendre' })).toBeVisible()
  await expect(header.getByRole('button', { name: 'Interrompre' })).toHaveCount(0)
  await header.getByRole('button', { name: 'Reprendre' }).click()
  const resumed = page.getByRole('tab', { name: /\(reprise\)/ })
  await expect(resumed).toContainText('attend une réponse')
  await expect(page.getByRole('region', { name: 'Agent Claude Code' }).getByRole('status')).toHaveText(
    /attend une réponse/,
  )

  await page.reload()
  await expect(resumed).toContainText('attend une réponse')
  await expect(tab.filter({ hasNotText: '(reprise)' })).toContainText('terminé')
  // La barre latérale distingue la session reprise de l'ancienne.
  const sidebar = page.getByRole('region', { name: 'Agents de l’atelier' })
  await expect(sidebar.getByRole('button', { name: /\(reprise\)/ })).toHaveCount(1)
  await expect(sidebar.getByRole('button')).toHaveCount(2)

  // Fermer l'onglet repris : il disparaît, et son agent est arrêté.
  await page
    .getByRole('region', { name: 'Agent Claude Code' })
    .getByRole('button', { name: 'Fermer' })
    .click()
  await expect(resumed).toHaveCount(0)
  await app.close()
})

test('le point « travaille » pulse brièvement et respecte le mouvement réduit', async () => {
  const repo = join(dir, 'proj')
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch(electronOptions(dir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
    WU_FAKE_AGENT_SCENARIO: 'working',
  }))
  try {
    const page = await app.firstWindow()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Claude Code dans proj' }).click()
    const status = page.getByRole('region', { name: 'Agent Claude Code' }).getByRole('status')
    await expect(status).toHaveText(/travaille/)
    const point = status.locator('.agent-state-icon')
    await expect(point.locator('svg.lucide-circle-dot')).toBeVisible()
    await expect(point).toHaveCSS('animation-name', 'none')

    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(point).toHaveCSS('animation-name', 'agent-state-pulse')
    const durationMs = await point.evaluate((element) => {
      const style = getComputedStyle(element)
      const repetitions = style.animationIterationCount === 'infinite'
        ? Infinity
        : Number(style.animationIterationCount)
      return parseFloat(style.animationDuration) * 1000 * repetitions
    })
    expect(durationMs).toBeGreaterThan(0)
    expect(durationMs).toBeLessThanOrEqual(5000)
  } finally {
    await app.close()
  }
})

test('Codex stocke le thread signalé par notify et reprend ce thread après la sortie', async () => {
  const repo = join(dir, 'proj')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch(electronOptions(dir, {
    WU_CODEX_BIN: resolve('tests/fixtures/fake-agent'),
    WU_FAKE_AGENT_SCENARIO: 'question',
  }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await expect(page.getByRole('button', { name: 'Codex dans proj' })).toBeVisible()
    await page.keyboard.press('Control+Shift+B')
    await expect(page.getByRole('complementary', { name: 'Barre latérale' })).toBeHidden()
    await page.keyboard.press('Control+Shift+P')
    const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
    const search = palette.getByRole('combobox')
    await search.fill('Lancer Codex')
    await expect(palette.getByRole('option', { selected: true })).toHaveText('Lancer Codex')
    await search.press('Enter')
    const tab = page.getByRole('tab', { name: /Codex · proj/ })
    await expect(tab).toBeVisible()
    const sessions = () => page.evaluate(() => window.wu.invoke('agents:list', {}))
    const id = (await sessions())[0]!.id
    const resume = (sessionId: string, terminalId: string) =>
      page.evaluate(
        ({ sessionId, terminalId }) =>
          window.wu.invoke('agents:resume', { sessionId, terminalId, cols: 80, rows: 24 }),
        { sessionId, terminalId },
      )
    await expect(resume(id, crypto.randomUUID())).rejects.toThrow(/identifiant.*Codex/i)
    await page.locator('.terminal-host').first().click()
    await page.keyboard.type('oui\n')
    await expect(tab).toContainText('terminé')
    await expect
      .poll(async () => (await sessions())[0])
      .toMatchObject({ agent: 'codex', terminalId: null, state: 'done' })

    const terminalId = crypto.randomUUID()
    await expect(resume(id, terminalId)).resolves.toMatchObject({ id, agent: 'codex' })
    const output = () =>
      page.evaluate(async (id) => (await window.wu.invoke('terminal:attach', { id })).data, terminalId)
    await expect.poll(output).toContain('Reprise du thread 019a0000-0000-7000-8000-000000000001')
  } finally {
    await app.close()
  }
})

test('le volet Codex restauré après un redémarrage reprend le même thread', async () => {
  const repo = join(dir, 'proj')
  execFileSync('git', ['init', '-q', repo])
  const launch = () => _electron.launch(electronOptions(dir, {
    WU_CODEX_BIN: resolve('tests/fixtures/fake-agent'),
    WU_FAKE_AGENT_SCENARIO: 'success',
  }))
  const app = await launch()
  let sessionId: string
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Codex dans proj' }).click()
    const header = page.getByRole('region', { name: 'Agent Codex' })
    await expect(header.getByRole('button', { name: 'Reprendre' })).toBeVisible()
    const [session] = await page.evaluate(() => window.wu.invoke('agents:list', {}))
    sessionId = session!.id
  } finally {
    await app.close()
  }

  const restarted = await launch()
  try {
    const page = await restarted.firstWindow()
    const header = page.getByRole('region', { name: 'Agent Codex' })
    await expect(header.getByRole('status')).toHaveText(/terminé/)
    await header.getByRole('button', { name: 'Reprendre' }).click()
    await expect(page.getByRole('tab', { name: /Codex.*\(reprise\)/ })).toBeVisible()
    expect(await page.evaluate(() => window.wu.invoke('agents:list', {}))).toEqual([
      expect.objectContaining({ id: sessionId }),
    ])
  } finally {
    await restarted.close()
  }
})

test('deux onglets agents restent compacts et une liste longue défile à la molette et au clavier', async () => {
  const repo = join(dir, 'projet')
  const linked = join(dir, 'chantier')
  const branch = 'fix/branche-avec-un-nom-volontairement-long'
  execFileSync('git', ['init', '-qb', 'main', repo])
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'base')
  git('worktree', 'add', '-qb', branch, linked)
  const app = await _electron.launch(electronOptions(dir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
    WU_FAKE_AGENT_SCENARIO: 'question',
  }))
  try {
    const page = await app.firstWindow()
    // Sous Wayland, redimensionner une fenêtre pas encore affichée bloque son premier rendu : la fenêtre ne s’affiche jamais (#431).
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(true)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 860))
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('treeitem', { name: branch, exact: true }).click()
    const launch = page.getByRole('button', { name: `Claude Code dans ${branch}`, exact: true })
    const tablist = page.getByRole('tablist', { name: 'Onglets de terminaux' })
    const tabs = tablist.getByRole('tab')
    const isOverflowing = () => tablist.evaluate((list) => list.scrollWidth > list.clientWidth)
    for (let count = 1; count <= 2; count++) {
      await launch.click()
      await expect(tabs).toHaveCount(count)
    }
    await expect(tabs.last()).toContainText('attend une réponse')
    expect(await isOverflowing()).toBe(false)
    await expect(tablist).toHaveCSS('scrollbar-width', 'thin')

    for (let count = 3; count <= 5; count++) {
      await launch.click()
      await expect(tabs).toHaveCount(count)
    }
    expect(await isOverflowing()).toBe(true)
    const scrollLeft = () => tablist.evaluate((list) => list.scrollLeft)
    await expect.poll(scrollLeft).toBeGreaterThan(0)
    const right = await scrollLeft()
    await tablist.hover()
    await page.mouse.wheel(0, -400)
    await expect.poll(scrollLeft).toBeLessThan(right)

    await tabs.first().focus()
    await tabs.first().press('End')
    await expect(tabs.last()).toBeFocused()
    await tabs.last().press('Enter')
    await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
    await expect(tabs.last()).toBeInViewport()
    await expect.poll(scrollLeft).toBeGreaterThan(0)
  } finally {
    await app.close()
  }
})

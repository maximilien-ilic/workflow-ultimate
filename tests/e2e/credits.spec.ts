import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { _electron, expect, test } from '@playwright/test'
import type { ScheduledPrompt } from '../../src/shared/schedule'
import { electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-credits-')))
})

test('la programmation conserve le brouillon refusé et celui saisi pendant la confirmation', async () => {
  const project = join(dir, 'projet')
  execFileSync('git', ['init', '-q', project])
  const app = await _electron.launch(electronOptions(dir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
    WU_FAKE_AGENT_SCENARIO: 'question',
  }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), project)
    await page.reload()
    await page.getByRole('button', { name: 'Claude Code dans projet' }).click()
    await expect(page.getByRole('tab', { name: /Claude Code · projet/ })).toContainText('attend une réponse')
    await page.getByRole('button', { name: 'Ouvrir l’accueil' }).click()

    const panel = page.getByRole('region', { name: 'Prompts programmés' })
    const agent = panel.getByLabel('Agent')
    const time = panel.getByLabel('Heure')
    const prompt = panel.getByRole('textbox', { name: 'Prompt' })
    const submit = panel.getByRole('button', { name: 'Programmer' })
    const target = await agent.inputValue()
    await time.fill('2000-01-01T10:00')
    await prompt.fill('Relis les changements')
    await submit.click()
    await expect(prompt).toHaveValue('Relis les changements')
    await expect(panel.getByRole('alert')).toHaveText(/passée/)
    await expect(time).toHaveValue('2000-01-01T10:00')
    await expect(agent).toHaveValue(target)

    await time.fill('2099-01-01T10:00')
    await submit.click()
    await expect(panel.getByRole('listitem')).toContainText('Relis les changements')
    await expect(prompt).toHaveValue('')
    await expect(panel.getByRole('alert')).toHaveCount(0)

    // Retarder la seule réponse d’ajout pour saisir un deuxième brouillon avant sa confirmation.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('schedule:add')
      ipcMain.handle('schedule:add', async (_event, request: Pick<ScheduledPrompt, 'sessionId' | 'prompt' | 'runAt'>) => {
        await new Promise<void>((resolve) => ipcMain.once('e2e:confirm-schedule', () => resolve()))
        return [{ ...request, id: 2, kind: 'prompt', createdAt: Date.now(), state: 'pending', detail: null }] satisfies ScheduledPrompt[]
      })
    })
    await prompt.fill('Vérifie les tests')
    await submit.click()
    await expect.poll(() => app.evaluate(({ ipcMain }) => ipcMain.listenerCount('e2e:confirm-schedule'))).toBe(1)
    await prompt.fill('Relis la documentation')
    await app.evaluate(({ ipcMain }) => { ipcMain.emit('e2e:confirm-schedule') })
    await expect(panel.getByRole('listitem')).toContainText('Vérifie les tests')
    await expect(prompt).toHaveValue('Relis la documentation')
  } finally {
    await app.close()
  }
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

test("l'accueil affiche le quota Codex et laisse Claude inconnu sans barre d'état fournie", async () => {
  const app = await _electron.launch(electronOptions(dir, { WU_CODEX_BIN: resolve('tests/fixtures/fake-codex-quota') }))
  try {
    const page = await app.firstWindow()
    const credits = page.getByRole('region', { name: 'Crédits' })
    await expect(credits.getByText('Épuisés')).toBeVisible()
    await expect(credits.getByText(/5 h : 100 %/)).toBeVisible()
    await expect(credits.getByText(/Inconnus : Aucune limite reçue/)).toBeVisible()
    // Le composeur reprend le niveau mesuré et propose l'autre agent, sans rien appliquer.
    const project = join(dir, 'projet-quota')
    execFileSync('git', ['init', '-q', project])
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), project)
    await page.reload()
    await page.getByRole('treeitem', { name: 'projet-quota', exact: true }).click()
    await page.keyboard.press('Control+Alt+Shift+k')
    const composer = page.getByRole('dialog', { name: 'Composer un prompt' })
    await composer.getByLabel('Destinataire').selectOption('codex')
    await expect(composer.getByLabel('Crédits Codex')).toHaveValue('out')
    await expect(composer.getByText(/Codex est à court de crédits, Claude Code est proposé/)).toBeVisible()
    await page.keyboard.press('Escape')
    // Sans session ouverte, rien à programmer ni à reprendre.
    await expect(page.getByRole('region', { name: 'Prompts programmés' }).getByRole('button', { name: 'Programmer' })).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('l’Accueil permet d’annuler au-delà de huit et cinquante envois et montre une reprise manquée', async () => {
  const initial = await _electron.launch(electronOptions(dir))
  await initial.firstWindow()
  await initial.close()

  const sessionId = 'c0a80101-0000-4000-8000-000000000001'
  const otherSessionId = 'c0a80101-0000-4000-8000-000000000002'
  const now = Date.now()
  {
    using db = new DatabaseSync(join(dir, 'data', 'workflow-ultimate', 'app.db'))
    const addSession = db.prepare(`
      INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at)
      VALUES (?, 'claude-code', ?, 'done', ?, ?)
    `)
    for (const id of [sessionId, otherSessionId]) addSession.run(id, dir, now, now)
    const schedule = db.prepare(`
      INSERT INTO scheduled_prompts (session_id, kind, prompt, run_at, state, created_at)
      VALUES (?, ?, ?, ?, 'pending', ?)
    `)
    const tomorrow = now + 24 * 60 * 60 * 1000
    for (let index = 1; index <= 51; index++)
      schedule.run(sessionId, 'prompt', `Prompt ${index}`, tomorrow + index, now)
    schedule.run(sessionId, 'resume', 'Reprendre', now - 1000, now - 2000)
    schedule.run(otherSessionId, 'resume', 'Reprendre', tomorrow + 100, now)
  }

  const app = await _electron.launch(electronOptions(dir))
  try {
    const page = await app.firstWindow()
    const prompts = page.getByRole('region', { name: 'Prompts programmés' })
    await expect(prompts.getByRole('button', { name: 'Annuler' })).toHaveCount(51)
    const ninth = prompts.getByRole('listitem').filter({ has: page.getByText(/· Prompt 9$/) })
    await ninth.getByRole('button', { name: 'Annuler' }).click()
    const last = prompts.getByRole('listitem').filter({ has: page.getByText(/· Prompt 51$/) })
    await last.getByRole('button', { name: 'Annuler' }).click()
    await expect(prompts.getByRole('button', { name: 'Annuler' })).toHaveCount(49)

    const credits = page.getByRole('region', { name: 'Crédits' })
    await expect(credits.getByRole('alert')).toContainText('Manqué')
    await expect(credits.getByRole('alert')).toContainText('L’application était fermée à l’heure prévue')
    await credits.getByRole('button', { name: /Annuler la reprise de Session fermée/ }).click()
    await expect(credits.getByRole('button', { name: /Annuler la reprise/ })).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('l’Accueil montre un envoi manqué avec son motif même avec huit envois en attente ou plus', async () => {
  const initial = await _electron.launch(electronOptions(dir))
  await initial.firstWindow()
  await initial.close()

  const sessionId = 'c0a80101-0000-4000-8000-000000000003'
  const now = Date.now()
  const reason = 'La machine était en veille à l’heure prévue : rien n’a été envoyé.'
  {
    using db = new DatabaseSync(join(dir, 'data', 'workflow-ultimate', 'app.db'))
    db.prepare(`
      INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at)
      VALUES (?, 'claude-code', ?, 'done', ?, ?)
    `).run(sessionId, dir, now, now)
    const schedule = db.prepare(`
      INSERT INTO scheduled_prompts (session_id, kind, prompt, run_at, state, detail, created_at)
      VALUES (?, 'prompt', ?, ?, ?, ?, ?)
    `)
    schedule.run(sessionId, 'Prompt manqué', now - 1000, 'missed', reason, now - 2000)
    const tomorrow = now + 24 * 60 * 60 * 1000
    for (let index = 1; index <= 9; index++) schedule.run(sessionId, `Prompt ${index}`, tomorrow + index, 'pending', null, now)
  }

  const app = await _electron.launch(electronOptions(dir))
  try {
    const page = await app.firstWindow()
    const prompts = page.getByRole('region', { name: 'Prompts programmés' })
    await expect(prompts.getByRole('button', { name: 'Annuler' })).toHaveCount(9)
    await expect(prompts.getByRole('alert')).toContainText('Prompt manqué')
    await expect(prompts.getByRole('alert')).toContainText(reason)
  } finally {
    await app.close()
  }
})

test('l’Accueil signale le prompt échu au redémarrage malgré huit annulations plus récentes', async () => {
  const initial = await _electron.launch(electronOptions(dir))
  await initial.firstWindow()
  await initial.close()

  const sessionId = 'c0a80101-0000-4000-8000-000000000004'
  const now = Date.now()
  {
    using db = new DatabaseSync(join(dir, 'data', 'workflow-ultimate', 'app.db'))
    db.prepare(`
      INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at)
      VALUES (?, 'claude-code', ?, 'done', ?, ?)
    `).run(sessionId, dir, now, now)
    const schedule = db.prepare(`
      INSERT INTO scheduled_prompts (session_id, kind, prompt, run_at, state, created_at)
      VALUES (?, 'prompt', ?, ?, ?, ?)
    `)
    const tomorrow = now + 24 * 60 * 60 * 1000
    schedule.run(sessionId, 'Prompt échu appli fermée', now - 1000, 'pending', now - 2000)
    for (let index = 1; index <= 8; index++)
      schedule.run(sessionId, `Prompt annulé ${index}`, tomorrow, 'cancelled', now)
    schedule.run(sessionId, 'Prompt encore en attente', tomorrow, 'pending', now)
  }

  const app = await _electron.launch(electronOptions(dir))
  try {
    const page = await app.firstWindow()
    const prompts = page.getByRole('region', { name: 'Prompts programmés' })
    const missed = prompts.getByRole('alert')
    await expect(missed).toContainText('Prompt échu appli fermée')
    await expect(missed).toContainText('L’application était fermée à l’heure prévue')
    await expect(prompts.getByRole('listitem').filter({ hasText: 'Prompt annulé' })).toHaveCount(7)
    const pending = prompts.getByRole('listitem').filter({ hasText: 'Prompt encore en attente' })
    await pending.getByRole('button', { name: 'Annuler' }).click()
    await expect(prompts.getByRole('button', { name: 'Annuler' })).toHaveCount(0)
    await expect(missed).toBeVisible()
  } finally {
    await app.close()
  }
})

function stopQuotaFixture(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
  }
}

test('deux demandes de fermeture attendent l’arrêt du serveur de quota Codex', async () => {
  const pidFile = join(dir, 'quota.pid')
  const bin = join(dir, 'codex-quota-silencieux')
  writeFileSync(bin, [
    '#!/usr/bin/env node',
    "process.on('SIGTERM', () => {})",
    `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))`,
    'setInterval(() => {}, 1000)',
    '',
  ].join('\n'), { mode: 0o700 })
  const app = await _electron.launch(electronOptions(dir, { WU_CODEX_BIN: bin }))
  let pid: number | undefined
  try {
    await app.firstWindow()
    await expect.poll(() => {
      try { return Number(readFileSync(pidFile, 'utf8')) } catch { return undefined }
    }).toBeGreaterThan(0)
    pid = Number(readFileSync(pidFile, 'utf8'))
    const closed = app.waitForEvent('close', { timeout: 8000 })
    await app.evaluate(({ app }) => {
      app.once('will-quit', () => setTimeout(() => app.quit(), 100))
      setImmediate(() => app.quit())
    })
    await closed
    expect(() => process.kill(pid!, 0)).toThrow(/ESRCH/)
  } finally {
    if (pid) stopQuotaFixture(pid)
    await app.close()
  }
})

test('la sortie du destinataire choisi ne redirige pas le prompt vers un autre agent', async () => {
  for (const name of ['alpha', 'beta']) execFileSync('git', ['init', '-q', join(dir, name)])
  const app = await _electron.launch(electronOptions(dir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
    WU_FAKE_AGENT_SCENARIO: 'question',
  }))
  try {
    const page = await app.firstWindow()
    for (const name of ['alpha', 'beta'])
      await page.evaluate((path) => window.wu.invoke('projects:add', { path }), join(dir, name))
    await page.reload()
    await page.getByRole('button', { name: 'Claude Code dans alpha' }).click()
    await expect(page.getByRole('tab', { name: /Claude Code · alpha/ })).toContainText('attend une réponse')
    await page.getByRole('treeitem', { name: 'beta', exact: true }).press('ArrowRight')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Claude Code dans beta' }).click()
    await expect(page.getByRole('tab', { name: /Claude Code · beta/ })).toContainText('attend une réponse')
    await page.getByRole('button', { name: 'Ouvrir l’accueil' }).click()

    const panel = page.getByRole('region', { name: 'Prompts programmés' })
    const agent = panel.getByLabel('Agent')
    const time = panel.getByLabel('Heure')
    const prompt = panel.getByRole('textbox', { name: 'Prompt' })
    const submit = panel.getByRole('button', { name: 'Programmer' })
    const beta = await agent.selectOption({ label: 'Claude Code · beta' })
    await time.fill('2099-01-01T10:00')
    await prompt.fill('Relis les changements de beta')
    await page.evaluate(async (id) => {
      const sessions = await window.wu.invoke('agents:list', {})
      const terminalId = sessions.find((session) => session.id === id)?.terminalId
      if (!terminalId) throw new Error('Terminal de beta introuvable')
      await window.wu.invoke('terminal:write', { id: terminalId, data: 'oui\r' })
    }, beta[0]!)

    await expect(agent.getByRole('option', { name: 'Claude Code · beta' })).toHaveCount(0)
    await expect(agent).toHaveValue('')
    await expect(submit).toBeDisabled()
    await expect(prompt).toHaveValue('Relis les changements de beta')
    await expect(time).toHaveValue('2099-01-01T10:00')
    expect(await page.evaluate(() => window.wu.invoke('schedule:list', {}))).toEqual([])

    const [alpha] = await agent.selectOption({ label: 'Claude Code · alpha' })
    await submit.click()
    await expect(panel.getByRole('listitem')).toContainText('Claude Code · alpha')
    expect(await page.evaluate(() => window.wu.invoke('schedule:list', {}))).toMatchObject([{ sessionId: alpha }])
  } finally {
    await app.close()
  }
})

import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, expect, type Page } from '@playwright/test'
import axe from 'axe-core'
import { electronOptions, test } from './electron-profile'

async function openAccounts(page: Page) {
  await page.getByRole('button', { name: /^Commandes/ }).click()
  const search = page.getByRole('combobox', { name: /commande/i })
  await search.fill('Comptes des agents')
  await search.press('Enter')
  return page.getByRole('dialog', { name: 'Comptes des agents' })
}

test('un agent se lance avec le compte choisi, isolé dans le profil, et le garde à la reprise', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  execFileSync('git', ['init', '-q', repo])
  // Le faux CLI note son dossier de config dans le dossier où il est lancé, puis quitte.
  // La lecture du quota Codex (`app-server`, lancée dans le dossier de l'appli) n'écrit rien.
  const cli = join(profileDir, 'record-config')
  writeFileSync(cli, '#!/bin/sh\n[ "$1" = app-server ] && exit 1\nprintf \'%s|%s\\n\' "${CLAUDE_CONFIG_DIR-}" "${CODEX_HOME-}" >> agent-config\n')
  chmodSync(cli, 0o700)
  const userClaude = join(profileDir, 'home', '.claude', 'settings.json')
  mkdirSync(join(userClaude, '..'), { recursive: true })
  writeFileSync(userClaude, '{"theme":"dark"}')
  const app = await _electron.launch(electronOptions(profileDir, { WU_CLAUDE_BIN: cli, WU_CODEX_BIN: cli }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await expect(page.getByRole('combobox', { name: 'Compte' })).toHaveCount(0)

    const dialog = await openAccounts(page)
    for (const [agent, name] of [['Claude Code', 'Pro'], ['Claude Code', 'Perso'], ['Codex', 'Pro']]) {
      await dialog.getByLabel(`Nouveau compte ${agent}`).fill(name!)
      await dialog.getByRole('region', { name: agent }).getByRole('button', { name: 'Ajouter' }).click()
      await expect(dialog.getByRole('region', { name: agent })).toContainText(name!)
    }
    await dialog.getByRole('button', { name: 'Supprimer le compte Perso de Claude Code' }).click()
    await dialog.getByRole('button', { name: 'Annuler' }).click()
    await expect(dialog.getByRole('region', { name: 'Claude Code' })).toContainText('Perso')
    await dialog.getByRole('button', { name: 'Supprimer le compte Perso de Claude Code' }).click()
    await dialog.getByRole('button', { name: 'Confirmer la suppression' }).click()
    await expect(dialog.getByRole('region', { name: 'Claude Code' })).not.toContainText('Perso')
    const violations = await page.evaluate(async (source) => {
      ;(0, eval)(source)
      const { violations } = await (window as Window & { axe: typeof axe }).axe.run(document.querySelector('dialog[open]')!)
      return violations.filter(({ impact }) => impact === 'serious' || impact === 'critical').map(({ id }) => id)
    }, axe.source)
    expect(violations).toEqual([])
    await dialog.getByRole('button', { name: 'Fermer' }).click()

    const accounts = join(profileDir, 'data', 'workflow-ultimate', 'accounts')
    const recorded = join(repo, 'agent-config')
    const lines = () => (existsSync(recorded) ? readFileSync(recorded, 'utf8').trim().split('\n') : [])
    await page.getByRole('combobox', { name: 'Compte' }).selectOption({ label: 'Claude Code · Pro' })
    // Un compte de Claude Code ne s'applique pas à Codex, qui garde son dossier par défaut (celui du test).
    await page.getByRole('button', { name: 'Codex dans projet' }).click()
    await expect.poll(lines).toEqual([`|${join(profileDir, 'codex')}`])
    await page.getByRole('button', { name: 'Claude Code dans projet' }).click()
    await expect.poll(() => lines().length).toBe(2)
    expect(lines()[1]).toMatch(new RegExp(`^${accounts}/claude-code/[0-9a-f-]{36}\\|$`))

    const session = await page.evaluate(async () =>
      (await window.wu.invoke('agents:list', {})).find(({ agent }) => agent === 'claude-code')!)
    expect(session.account).toBeTruthy()
    await expect.poll(() => page.evaluate(async (id) =>
      (await window.wu.invoke('agents:resumable', { sessionId: id })).length, session.id)).toBe(1)
    await page.evaluate((sessionId) => window.wu.invoke('agents:resume',
      { sessionId, terminalId: crypto.randomUUID(), cols: 80, rows: 24 }), session.id)
    await expect.poll(() => lines()[2]).toBe(lines()[1])

    expect(readFileSync(userClaude, 'utf8')).toBe('{"theme":"dark"}')
    expect(existsSync(join(profileDir, 'home', '.claude.json'))).toBe(false)
    expect(existsSync(join(profileDir, 'home', '.codex'))).toBe(false)
  } finally {
    await app.close()
  }
})

test('un compte Codex déclaré isole CODEX_HOME au lancement et le garde à la reprise du thread', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  execFileSync('git', ['init', '-q', repo])
  // Le faux CLI note son dossier de config, puis joue le faux agent, qui signale un thread Codex à la fin du tour.
  const cli = join(profileDir, 'record-config')
  writeFileSync(cli, `#!/bin/sh\n[ "$1" = app-server ] && exit 1\nprintf '%s|%s\\n' "\${CLAUDE_CONFIG_DIR-}" "\${CODEX_HOME-}" >> agent-config\nexec ${resolve('tests/fixtures/fake-agent')} "$@"\n`)
  chmodSync(cli, 0o700)
  const app = await _electron.launch(electronOptions(profileDir, { WU_CLAUDE_BIN: cli, WU_CODEX_BIN: cli }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    const dialog = await openAccounts(page)
    await dialog.getByLabel('Nouveau compte Codex').fill('Pro')
    await dialog.getByRole('region', { name: 'Codex' }).getByRole('button', { name: 'Ajouter' }).click()
    await expect(dialog.getByRole('region', { name: 'Codex' })).toContainText('Pro')
    await dialog.getByRole('button', { name: 'Fermer' }).click()

    const accounts = join(profileDir, 'data', 'workflow-ultimate', 'accounts')
    const recorded = join(repo, 'agent-config')
    const lines = () => (existsSync(recorded) ? readFileSync(recorded, 'utf8').trim().split('\n') : [])
    await page.getByRole('combobox', { name: 'Compte' }).selectOption({ label: 'Codex · Pro' })
    // Un compte de Codex ne s'applique pas à Claude Code, qui garde son dossier par défaut (celui du test).
    await page.getByRole('button', { name: 'Claude Code dans projet' }).click()
    await expect.poll(lines).toEqual([`${join(profileDir, 'claude')}|`])
    await page.getByRole('button', { name: 'Codex dans projet' }).click()
    await expect.poll(() => lines().length).toBe(2)
    expect(lines()[1]).toMatch(new RegExp(`^\\|${accounts}/codex/[0-9a-f-]{36}$`))

    const session = await page.evaluate(async () =>
      (await window.wu.invoke('agents:list', {})).find(({ agent }) => agent === 'codex')!)
    expect(session.account).toBeTruthy()
    await expect.poll(() => page.evaluate(async (id) =>
      (await window.wu.invoke('agents:resumable', { sessionId: id })).length, session.id)).toBe(1)
    const terminalId = crypto.randomUUID()
    await page.evaluate(({ sessionId, terminalId }) => window.wu.invoke('agents:resume',
      { sessionId, terminalId, cols: 80, rows: 24 }), { sessionId: session.id, terminalId })
    await expect.poll(() => lines()[2]).toBe(lines()[1])
    await expect.poll(() => page.evaluate(async (id) => (await window.wu.invoke('terminal:attach', { id })).data, terminalId))
      .toContain('Reprise du thread 019a0000-0000-7000-8000-000000000001')
    expect(existsSync(join(profileDir, 'home', '.codex'))).toBe(false)
  } finally {
    await app.close()
  }
})

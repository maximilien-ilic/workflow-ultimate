import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { _electron, expect, type Page } from '@playwright/test'
import axe from 'axe-core'
import { electronOptions, test } from './electron-profile'

async function openHooks(page: Page) {
  await page.getByRole('button', { name: /^Commandes/ }).click()
  const search = page.getByRole('combobox', { name: /commande/i })
  await search.fill('Hooks des agents')
  await search.press('Enter')
  return page.getByRole('dialog', { name: 'Hooks des agents' })
}

test('un hook désactivé pour un projet n’est plus injecté, sans toucher à la config de l’utilisateur', async ({ profileDir }) => {
  const [first, second] = ['premier', 'second'].map((name) => {
    const repo = join(profileDir, name)
    mkdirSync(repo)
    execFileSync('git', ['init', '-q', repo])
    return repo
  })
  // Le faux CLI note ses arguments dans le dossier où il est lancé.
  const cli = join(profileDir, 'record-args')
  writeFileSync(cli, '#!/bin/sh\nprintf \'%s\\n\' "$@" > agent-args\nread -r _\n')
  chmodSync(cli, 0o700)
  const options = electronOptions(profileDir, { WU_CLAUDE_BIN: cli })
  const userConfig = join(profileDir, 'claude', 'settings.json')
  mkdirSync(join(userConfig, '..'), { recursive: true })
  writeFileSync(userConfig, '{"theme":"dark"}')

  let app = await _electron.launch(options)
  try {
    let page = await app.firstWindow()
    for (const path of [first!, second!]) await page.evaluate((path) => window.wu.invoke('projects:add', { path }), path)
    await page.reload()

    let dialog = await openHooks(page)
    await dialog.getByLabel('Projet').selectOption({ label: 'premier' })
    const stop = dialog.getByRole('checkbox', { name: 'Claude Code · Stop' })
    await expect(stop).toBeChecked()
    await expect(dialog.getByRole('checkbox')).toHaveCount(6)
    await stop.click()
    await expect(stop).not.toBeChecked()

    const violations = await page.evaluate(async (source) => {
      ;(0, eval)(source)
      const { violations } = await (window as Window & { axe: typeof axe }).axe.run(document.querySelector('dialog[open]')!)
      return violations.filter(({ impact }) => impact === 'serious' || impact === 'critical').map(({ id }) => id)
    }, axe.source)
    expect(violations).toEqual([])
    await dialog.getByRole('button', { name: 'Fermer' }).click()

    // Le réglage survit au redémarrage et reste propre à son projet.
    await app.close()
    app = await _electron.launch(options)
    page = await app.firstWindow()
    dialog = await openHooks(page)
    await dialog.getByLabel('Projet').selectOption({ label: 'second' })
    await expect(dialog.getByRole('checkbox', { name: 'Claude Code · Stop' })).toBeChecked()
    await dialog.getByLabel('Projet').selectOption({ label: 'premier' })
    await expect(dialog.getByRole('checkbox', { name: 'Claude Code · Stop' })).not.toBeChecked()
    await dialog.getByRole('button', { name: 'Fermer' }).click()

    const injected = async (repo: string) => {
      await page.evaluate((cwd) => window.wu.invoke('agents:start',
        { terminalId: crypto.randomUUID(), cwd, agent: 'claude-code', cols: 80, rows: 24 }), repo)
      const file = join(repo, 'agent-args')
      await expect.poll(() => existsSync(file) && readFileSync(file, 'utf8').includes('--settings')).toBe(true)
      const args = readFileSync(file, 'utf8').split('\n')
      return Object.keys(JSON.parse(args[args.indexOf('--settings') + 1]!).hooks)
    }
    expect(await injected(first!)).toEqual(['SessionStart', 'UserPromptSubmit', 'Notification', 'PreToolUse'])
    expect(await injected(second!)).toContain('Stop')
    expect(readFileSync(userConfig, 'utf8')).toBe('{"theme":"dark"}')
  } finally {
    await app.close()
  }
})

test('les projets homonymes sont identifiables par leur chemin et gardent leurs hooks séparés', async ({ profileDir }) => {
  const repos = ['/clients/alpha', '/perso/alpha'].map((path) => {
    const repo = join(profileDir, path)
    mkdirSync(repo, { recursive: true })
    execFileSync('git', ['init', '-q', repo])
    return repo
  })
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    for (const path of repos) await page.evaluate((path) => window.wu.invoke('projects:add', { path }), path)
    await page.reload()

    const dialog = await openHooks(page)
    const project = dialog.getByLabel('Projet')
    const firstLabel = `alpha — ${repos[0]}`
    const secondLabel = `alpha — ${repos[1]}`
    await project.selectOption({ label: firstLabel })
    const stop = dialog.getByRole('checkbox', { name: 'Claude Code · Stop' })
    await expect(stop).toBeChecked()
    await stop.click()
    await expect(stop).not.toBeChecked()

    await project.selectOption({ label: secondLabel })
    await expect(dialog.getByRole('checkbox', { name: 'Claude Code · Stop' })).toBeChecked()
    await project.selectOption({ label: firstLabel })
    await expect(dialog.getByRole('checkbox', { name: 'Claude Code · Stop' })).not.toBeChecked()
  } finally {
    await app.close()
  }
})

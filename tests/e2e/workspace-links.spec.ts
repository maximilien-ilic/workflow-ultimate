import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

const exec = promisify(execFile)
// shortcut: le runner Ubuntu de la CI ne peut pas initialiser le sandbox Chromium ; en local, le sandbox
// reste actif (AGENTS.md). Retirer le flag quand le runner le pourra.
const noSandbox = process.env['CI'] ? ['--no-sandbox'] : []
const URL = 'https://github.com/o/r/pull/12'

test('une URL de PR collée sur un workspace le fait retrouver par la palette et la CLI', async ({ profileDir }) => {
  test.setTimeout(120_000)
  const repo = join(profileDir, 'proj')
  const linked = join(profileDir, 'sujet')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'])
  execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '-b', 'feat/sujet', linked])

  const options = electronOptions(profileDir)
  const app = await _electron.launch(options)
  try {
    const executable = await app.evaluate(() => process.execPath)
    const cliArgs = [...noSandbox, ...options.args.map((arg) => (arg.endsWith('.js') ? resolve(arg) : arg))]
    const find = async (url: string) =>
      JSON.parse((await exec(executable, [...cliArgs, 'worktrees', 'find', url], { env: options.env, timeout: 30_000 })).stdout)
    const page = await app.firstWindow()
    const project = await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    const main = page.getByRole('treeitem', { name: 'main', exact: true })
    const topic = page.getByRole('treeitem', { name: 'feat/sujet', exact: true })
    await topic.click()

    const open = page.getByRole('button', { name: 'Lier une PR ou une issue…' })
    await open.click()
    const field = page.getByRole('textbox', { name: 'URL de PR ou d’issue' })
    await field.fill('https://example.com/o/r/pull/12')
    await field.press('Enter')
    await expect(page.getByRole('alert')).toContainText('github.com')
    await field.fill(`${URL}/files`)
    await field.press('Enter')
    const links = page.getByRole('list', { name: 'PR et issues liées' })
    await expect(links).toContainText('o/r#12')

    expect(await find(URL)).toEqual([{ projectId: project.id, path: linked, branch: 'feat/sujet', main: false, url: URL }])

    await main.click()
    await expect(links).toBeHidden()
    await page.getByRole('button', { name: /^Commandes/ }).click()
    const search = page.getByRole('combobox', { name: /commande/i })
    await search.fill(URL)
    await search.press('Enter')
    await expect(topic).toHaveAttribute('aria-selected', 'true')

    for (const query of [`${URL}/files?view=1#diff`, 'o/r#12']) {
      await main.click()
      await page.getByRole('button', { name: /^Commandes/ }).click()
      const paletteSearch = page.getByRole('combobox', { name: /commande/i })
      await paletteSearch.fill(query)
      await paletteSearch.press('Enter')
      await expect(topic).toHaveAttribute('aria-selected', 'true')
    }

    await links.getByRole('button', { name: 'Délier o/r#12' }).click()
    await expect(links).toBeHidden()
    expect(await find(URL)).toEqual([])
  } finally {
    await app.close()
  }
})

test('la palette ouvre le formulaire de liaison puis retire le lien au clavier', async ({ profileDir }) => {
  test.setTimeout(120_000)
  const repo = join(profileDir, 'proj')
  const linked = join(profileDir, 'sujet')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'])
  execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '-b', 'feat/sujet', linked])

  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await expect(page.getByRole('treeitem', { name: 'feat/sujet', exact: true })).toBeVisible()
    const runCommand = async (query: string) => {
      await page.getByRole('button', { name: /^Commandes/ }).click()
      const search = page.getByRole('combobox', { name: /commande/i })
      await search.fill(query)
      await expect(page.getByRole('listbox', { name: 'Commandes' }).getByRole('option').first()).toBeVisible()
      await search.press('Enter')
    }

    await runCommand('feat/sujet Lier')
    const field = page.getByRole('textbox', { name: 'URL de PR ou d’issue' })
    await expect(field).toBeFocused()
    await field.fill(URL)
    await field.press('Enter')
    const links = page.getByRole('list', { name: 'PR et issues liées' })
    await expect(links).toContainText('o/r#12')

    await runCommand('Délier o/r#12')
    await expect(links).toBeHidden()
    await expect(page.getByRole('treeitem', { name: 'feat/sujet', exact: true })).toHaveAttribute('aria-selected', 'true')
  } finally {
    await app.close()
  }
})

test('revenir sur un worktree ne rouvre pas le formulaire demandé par la palette', async ({ profileDir }) => {
  test.setTimeout(120_000)
  const repo = join(profileDir, 'proj')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'])
  execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '-b', 'feat/sujet', join(profileDir, 'sujet')])

  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    const topic = page.getByRole('treeitem', { name: 'feat/sujet', exact: true })
    await expect(topic).toBeVisible()
    await page.getByRole('button', { name: /^Commandes/ }).click()
    const search = page.getByRole('combobox', { name: /commande/i })
    await search.fill('feat/sujet Lier')
    await expect(page.getByRole('listbox', { name: 'Commandes' }).getByRole('option').first()).toBeVisible()
    await search.press('Enter')
    const field = page.getByRole('textbox', { name: 'URL de PR ou d’issue' })
    await expect(field).toBeFocused()

    await page.getByRole('treeitem', { name: 'main', exact: true }).click()
    await topic.click()
    await expect(topic).toHaveAttribute('aria-selected', 'true')
    await expect(field).toBeHidden()
  } finally {
    await app.close()
  }
})

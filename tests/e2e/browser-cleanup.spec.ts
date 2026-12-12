import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

test('retirer un worktree ferme ses vues et ses onglets, même après avoir recréé son chemin', async ({ profileDir }) => {
  const repo = join(profileDir, 'repo')
  const path = join(profileDir, 'linked')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args])
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'init')
  git('worktree', 'add', '-b', 'linked', path)
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    const { id } = await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    const linked = page.getByRole('treeitem', { name: 'linked', exact: true })
    await linked.click()
    const navigation = page.getByRole('navigation', { name: 'Espaces de travail' })
    await navigation.getByRole('button', { name: 'Navigateur' }).click()
    const browser = page.getByRole('region', { name: 'Navigateur' })
    await browser.getByRole('textbox', { name: 'Adresse' }).fill('localhost:3000')
    await browser.getByRole('button', { name: 'Ouvrir', exact: true }).click()
    await browser.getByRole('button', { name: 'Nouvel onglet' }).click()
    const views = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.contentView.children.length)
    await expect.poll(views).toBe(1)
    await page.evaluate(({ projectId, path }) => window.wu.invoke('worktrees:remove', { projectId, path, force: false }), { projectId: id, path })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect.poll(views).toBe(0)
    git('worktree', 'add', path, 'linked')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await navigation.getByRole('button', { name: 'Atelier' }).click()
    await linked.click()
    await navigation.getByRole('button', { name: 'Navigateur' }).click()
    await expect(browser.getByRole('button', { name: 'Fermer l’onglet' })).toBeDisabled()
  } finally {
    await app.close()
  }
})

test('retirer un projet efface ses cookies et conserve ceux du projet voisin', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    async function add(name: string) {
      const repo = join(profileDir, name)
      execFileSync('git', ['init', '-q', repo])
      return (await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)).id
    }
    const ids = [await add('alpha'), await add('beta')]
    await app.evaluate(async ({ session }, ids) => {
      for (const id of ids) await session.fromPartition(`persist:browser-${id}`).cookies.set({
        url: 'https://example.test', name: 'project', value: id,
      })
    }, ids)
    await page.evaluate((id) => window.wu.invoke('projects:removeChecked', { id }), ids[0]!)
    const values = await app.evaluate(({ session }, ids) => Promise.all(ids.map(async (id) => {
      const cookies = await session.fromPartition(`persist:browser-${id}`).cookies.get({ name: 'project' })
      return cookies.map(({ value }) => value)
    })), ids)
    expect(values).toEqual([[], [ids[1]]])
  } finally {
    await app.close()
  }
})

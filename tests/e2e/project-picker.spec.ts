import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { mkdirSync, renameSync } from 'node:fs'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

test('Ctrl+Maj+O trouve les projets et worktrees et garde les derniers choix', async ({ profileDir }) => {
  const alpha = join(profileDir, 'alpha')
  const beta = join(profileDir, 'bêta')
  for (const repo of [alpha, beta]) {
    mkdirSync(repo, { recursive: true })
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'],
      { cwd: repo },
    )
  }
  execFileSync('git', ['worktree', 'add', '-q', '-b', 'feature/rapide', join(profileDir, 'linked worktree')], { cwd: beta })

  const launch = () =>
    _electron.launch(electronOptions(profileDir))
  const app = await launch()
  try {
    const page = await app.firstWindow()
    await page.evaluate(
      async (paths) => {
        for (const path of paths) await window.wu.invoke('projects:add', { path })
      },
      [alpha, beta],
    )
    await page.reload()
    const tree = page.getByRole('tree', { name: 'Projets et worktrees' })
    await tree.getByRole('treeitem', { name: 'bêta', exact: true }).click() // groupe replié
    await page.getByRole('button', { name: 'Terminal dans alpha' }).click()
    await expect(page.getByRole('textbox', { name: 'Terminal input' })).toBeFocused()
    await page.keyboard.press('Control+Shift+o')
    const picker = page.getByRole('dialog', { name: 'Projets et worktrees' })
    const search = picker.getByRole('combobox')
    await expect(search).toBeFocused()
    await search.fill('betaftrrp') // accents ignorés, sous-séquence du libellé projet + branche
    await search.press('Enter')
    await expect(picker).toBeHidden()
    await expect(tree.getByRole('treeitem', { name: 'feature/rapide' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await page.keyboard.press('Control+Shift+o')
    await expect(picker.getByRole('option').first()).toHaveText('bêta · feature/rapide')
    await search.fill('alpha')
    await search.press('Enter')
    await expect(page.getByRole('button', { name: 'Terminal dans alpha' })).toBeVisible()
  } finally {
    await app.close()
  }

  const restarted = await launch()
  try {
    const page = await restarted.firstWindow()
    await expect(page.getByRole('treeitem', { name: 'bêta', exact: true })).toBeVisible()
    await page.keyboard.press('Control+Shift+o')
    const picker = page.getByRole('dialog', { name: 'Projets et worktrees' })
    await expect(picker.getByRole('option').first()).toHaveText('alpha')
    await expect(picker.getByRole('option').nth(1)).toHaveText('bêta · feature/rapide')
    await picker.getByRole('combobox').press('Escape')

    await page.keyboard.press('Control+Shift+P')
    const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
    const search = palette.getByRole('combobox')
    await search.fill('betaftrrp')
    await expect(palette.getByRole('option', { selected: true })).toHaveText('bêta · feature/rapide')
    await expect(search).toHaveAttribute('aria-activedescendant', /^\S+$/)
    await search.press('Enter')
    const tree = page.getByRole('tree', { name: 'Projets et worktrees' })
    await expect(tree.getByRole('treeitem', { name: 'feature/rapide' })).toHaveAttribute(
      'aria-selected', 'true',
    )

    await page.keyboard.press('Control+Shift+P')
    await search.fill('alpha')
    await expect(palette.getByRole('option', { selected: true })).toHaveText('alpha')
    await search.press('Enter')
    await expect(page.getByRole('button', { name: 'Terminal dans alpha' })).toBeVisible()
  } finally {
    await restarted.close()
  }
})

test('le sélecteur distingue un projet inaccessible d’une liste vide', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet-déplacé')
  mkdirSync(repo, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    renameSync(repo, join(profileDir, 'nouvel-emplacement'))
    await page.reload()
    const sidebar = page.getByRole('complementary', { name: 'Barre latérale' })
    await expect(sidebar.getByRole('alert')).toContainText('projet-déplacé')

    await page.keyboard.press('Control+Shift+o')
    const picker = page.getByRole('dialog', { name: 'Projets et worktrees' })
    await expect(picker.getByRole('alert')).toContainText('projet-déplacé')
    await expect(picker.getByText('Aucun projet ou worktree trouvé.')).toBeHidden()
    await picker.getByRole('combobox').press('Escape')

    const available = join(profileDir, 'projet-disponible')
    mkdirSync(available, { recursive: true })
    execFileSync('git', ['init', '-q', '-b', 'main', available])
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), available)
    await page.reload()
    await expect(sidebar.getByRole('treeitem', { name: 'projet-disponible', exact: true })).toBeVisible()
    await page.keyboard.press('Control+Shift+o')
    await expect(picker.getByRole('alert')).toContainText('projet-déplacé')
    const search = picker.getByRole('combobox')
    await search.fill('projet-disponible')
    await expect(picker.getByRole('option', { selected: true })).toHaveText('projet-disponible')
    await search.press('Enter')
    await expect(picker).toBeHidden()
  } finally {
    await app.close()
  }
})

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, expect, type Locator, type Page } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

const LONG_BRANCH = 'feat/une-branche-vraiment-tres-longue-pour-tester-les-menus-et-les-debordements'
const THEMES = ['Lac Rouge, jour', 'Verre', 'Néon']
const REVIEW_WINDOW = { width: 1280, height: 600 }

// Éléments qui affichent une barre de défilement alors que leur contenu tient ou déborde de quelques pixels.
// `vertical` autorise le défilement vertical d’une vraie longue liste ; le défilement horizontal est toujours interdit.
function scrollbars(root: Locator, vertical: string[] = []): Promise<string[]> {
  return root.evaluate((element, allowed) => {
    const describe = (el: Element) =>
      `${el.tagName.toLowerCase()}${el.className ? `.${el.className}` : ''}[${el.getAttribute('aria-label') ?? ''}]`
    const scrolls = (value: string) => value === 'auto' || value === 'scroll'
    return [element, ...element.querySelectorAll('*')].flatMap((el) => {
      const style = getComputedStyle(el)
      const sideways = scrolls(style.overflowX) && el.scrollWidth > el.clientWidth
      const down = scrolls(style.overflowY) && el.scrollHeight > el.clientHeight && !allowed.some((s) => el.matches(s))
      return sideways || down
        ? [`${describe(el)} ${el.scrollWidth}x${el.scrollHeight} dans ${el.clientWidth}x${el.clientHeight}`]
        : []
    })
  }, vertical)
}

async function chooseTheme(page: Page, theme: string) {
  const spaces = page.getByRole('navigation', { name: 'Espaces de travail' })
  await spaces.getByRole('button', { name: /Thèmes/ }).click()
  await page.getByRole('button', { name: new RegExp(`^${theme}`) }).click()
  await spaces.getByRole('button', { name: /Atelier/ }).click()
}

test('les menus et popovers n’affichent pas de barre de défilement inutile', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'init'])
  execFileSync('git', ['-C', repo, 'worktree', 'add', '-qb', LONG_BRANCH, join(profileDir, 'long')])
  writeFileSync(join(repo, 'note.txt'), 'nouvelle ligne\n')
  execFileSync('git', ['-C', repo, 'add', 'note.txt'])
  const config = join(profileDir, 'config', 'workflow-ultimate')
  mkdirSync(config, { recursive: true })
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ orcaImport: { seen: true } }))
  const app = await _electron.launch(electronOptions(profileDir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'), WU_FAKE_AGENT_SCENARIO: 'question',
  }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    const tree = page.getByRole('treeitem')
    await tree.first().click()
    await tree.first().press('ArrowRight')
    await tree.filter({ hasText: LONG_BRANCH }).click()
    const spaces = page.getByRole('navigation', { name: 'Espaces de travail' })

    for (const theme of THEMES) {
      await chooseTheme(page, theme)

      await page.keyboard.press('Control+Shift+p')
      const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
      expect(await scrollbars(palette, ['[role=listbox]']), `palette · ${theme}`).toEqual([])
      await palette.getByRole('combobox').fill('Thèmes')
      expect(await scrollbars(palette), `palette filtrée · ${theme}`).toEqual([])
      await page.keyboard.press('Escape')

      await page.keyboard.press('Control+Shift+o')
      const picker = page.getByRole('dialog', { name: 'Projets et worktrees' })
      expect(await scrollbars(picker, ['[role=listbox]']), `sélecteur de projet · ${theme}`).toEqual([])
      await page.keyboard.press('Escape')

      await page.getByRole('button', { name: /Plus d’actions pour/ }).last().click()
      const menu = page.locator('.project-menu:popover-open')
      await expect(menu).toBeVisible()
      expect(await scrollbars(menu), `menu Plus d’actions · ${theme}`).toEqual([])
      await page.keyboard.press('Escape')

      await page.keyboard.press('Control+Alt+Shift+k')
      const composer = page.getByRole('dialog', { name: 'Composer un prompt' })
      await expect(composer).toBeVisible()
      expect(await scrollbars(composer), `composeur · ${theme}`).toEqual([])
      await page.keyboard.press('Escape')
    }

    await app.evaluate(({ BrowserWindow }, { width, height }) => BrowserWindow.getAllWindows()[0]!.setSize(width, height), REVIEW_WINDOW)
    for (const theme of THEMES) {
      await chooseTheme(page, theme)
      await spaces.getByRole('button', { name: /Diff/ }).click()
      const review = page.getByRole('region', { name: 'Diff du worktree' })
      await expect(review.getByRole('heading', { level: 2 })).toBeVisible()
      const tools = review.locator('.review-tools:not([hidden])')
      await expect(tools.first()).toBeVisible()
      for (const tool of await tools.all())
        expect(await scrollbars(tool, ['.review-tools']), `outils de revue · ${theme}`).toEqual([])
      await spaces.getByRole('button', { name: /Atelier/ }).click()
    }
  } finally {
    await app.close()
  }
})

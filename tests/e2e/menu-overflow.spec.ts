import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, expect, type Locator, type Page } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

const LONG_BRANCH = 'feat/une-branche-vraiment-tres-longue-pour-tester-les-menus-et-les-debordements'
const THEMES = ['Lac Rouge, jour', 'Verre', 'Néon']
const REVIEW_WINDOW = { width: 1280, height: 600 }
const MIN_DIFF_HEIGHT = 240
const FILLED_COMMENTS = 35
const GUARDED_FILES = 12
const DENSITIES = ['compact', 'comfortable'] as const
const MAIN_VIEWS = ['Atelier', 'Diff', 'Tâches', 'Mission', 'Ville', 'Mémoire', 'Thèmes']
// Avec un projet, le panneau de PR resserre l’accueil sur une colonne qui défile à juste titre : seule la vue Atelier sans projet est testée.
const VIEWS_WITH_PROJECT = MAIN_VIEWS.slice(1)
const MAIN_THEMES = ['Lac Rouge, nuit', 'Lac Rouge, jour', 'Verre', 'Néon']
const MAIN_WINDOW = { width: 1280, height: 800 }
const TALL_WINDOW = { width: 1280, height: 1000 }
// La liste des thèmes est longue par nature : elle défile, les autres vues tiennent dans la fenêtre.
const LONG_VIEWS = ['.theme-workspace']
const SMALL_WINDOWS = [{ width: 1280, height: 600, template: true }, { width: 1000, height: 450, template: false }]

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

// L’élément et ses ancêtres qui peuvent défiler : un seul doit rester, sinon les barres s’imbriquent.
function scrollingAncestors(element: Locator): Promise<string[]> {
  return element.evaluate((el) => {
    const found: string[] = []
    for (let node: Element | null = el; node; node = node.parentElement) {
      const { overflowY } = getComputedStyle(node)
      if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) found.push(node.className)
    }
    return found
  })
}

// Le bouton est entièrement visible : dans la fenêtre et dans le cadre du panneau qui pourrait le couper.
async function expectWithin(button: Locator, panel: Locator, label: string) {
  await expect(button, label).toBeInViewport({ ratio: 1 })
  const [inner, outer] = await Promise.all([button.boundingBox(), panel.boundingBox()])
  expect(inner!.y + inner!.height, `${label} coupé par le bas du panneau`).toBeLessThanOrEqual(outer!.y + outer!.height)
}

async function chooseTheme(page: Page, theme: string) {
  const spaces = page.getByRole('navigation', { name: 'Espaces de travail' })
  await spaces.getByRole('button', { name: /Thèmes/ }).click()
  await page.getByRole('button', { name: new RegExp(`^${theme}`) }).click()
  await spaces.getByRole('button', { name: /Atelier/ }).click()
}

for (const density of DENSITIES) test(`les menus et popovers n’affichent pas de barre de défilement inutile (${density})`, async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'init'])
  execFileSync('git', ['-C', repo, 'worktree', 'add', '-qb', LONG_BRANCH, join(profileDir, 'long')])
  writeFileSync(join(repo, 'note.txt'), 'nouvelle ligne\n')
  execFileSync('git', ['-C', repo, 'add', 'note.txt'])
  const config = join(profileDir, 'config', 'workflow-ultimate')
  mkdirSync(config, { recursive: true })
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ orcaImport: { seen: true }, appearance: { density } }))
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
    await expect.poll(() => page.evaluate(() => innerHeight)).toBeLessThanOrEqual(REVIEW_WINDOW.height)
    for (const theme of THEMES) {
      await chooseTheme(page, theme)
      await spaces.getByRole('button', { name: /Diff/ }).click()
      const review = page.getByRole('region', { name: 'Diff du worktree' })
      await expect(review.getByRole('heading', { level: 2 })).toBeVisible()
      await expect(page.getByRole('heading', { name: /Gabarit du projet/ })).toBeVisible()
      const tools = review.locator('.review-tools:not([hidden])')
      await expect(tools.first()).toBeVisible()
      for (const tool of await tools.all())
        expect(await scrollbars(tool), `outils de revue · ${theme}`).toEqual([])
      for (const section of [review.locator('.review-comments'), review.locator('.review-checkpoints')])
        if (await section.count()) expect((await scrollingAncestors(section)).length, `défilement imbriqué · ${theme}`).toBeLessThanOrEqual(1)
      for (const name of ['Commiter', 'Pousser'])
        await expectWithin(review.getByRole('button', { name, exact: true }), review, `${name} · ${theme}`)
      await spaces.getByRole('button', { name: /Atelier/ }).click()
    }
  } finally {
    await app.close()
  }
})

for (const density of DENSITIES) test(`la revue d’une petite fenêtre garde son diff et ses confirmations de commit atteignables (${density})`, async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  writeFileSync(join(repo, 'a.txt'), 'ligne\n'.repeat(600))
  execFileSync('git', ['-C', repo, 'add', 'a.txt'])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base'])
  writeFileSync(join(repo, 'a.txt'), 'modifiée\n'.repeat(600))
  for (let i = 0; i < GUARDED_FILES; i++) writeFileSync(join(repo, `.env.local${i}`), 'MODE=exemple\n')
  mkdirSync(join(profileDir, 'config', 'workflow-ultimate'), { recursive: true })
  writeFileSync(join(profileDir, 'config', 'workflow-ultimate', 'settings.json'), JSON.stringify({ orcaImport: { seen: true }, appearance: { density } }))
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    const [project] = await page.evaluate(() => window.wu.invoke('projects:list', {}))
    await page.evaluate(async ({ projectId, worktreePath, count }) => {
      for (let line = 1; line <= count; line++)
        await window.wu.invoke('review:addComment', { projectId, worktreePath, path: 'a.txt', side: 'after', line, body: `Commentaire ${line}` })
    }, { projectId: project!.id, worktreePath: repo, count: FILLED_COMMENTS })
    await page.reload()
    await page.getByRole('treeitem').first().click()
    const spaces = page.getByRole('navigation', { name: 'Espaces de travail' })

    for (const { width, height, template } of SMALL_WINDOWS) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setSize(size.width, size.height), { width, height })
      for (const theme of ['Verre', 'Néon']) {
        const label = `${width}×${height} · ${theme}`
        await chooseTheme(page, theme)
        const dismiss = page.getByRole('button', { name: 'Plus tard' })
        if (!template && await dismiss.isVisible()) await dismiss.click()
        await spaces.getByRole('button', { name: /Diff/ }).click()
        const review = page.getByRole('region', { name: 'Diff du worktree' })
        await expect(review.getByRole('textbox', { name: 'Message de commit' })).toBeVisible()
        await expect(review.getByText(/Commentaire 1\b/).first()).toBeAttached()
        const editor = await review.locator('.review-editor').boundingBox()
        expect(editor!.height, `hauteur du diff · ${label}`).toBeGreaterThanOrEqual(MIN_DIFF_HEIGHT)

        await review.getByRole('textbox', { name: 'Message de commit' }).fill('chore: essai')
        await review.getByRole('button', { name: 'Commiter', exact: true }).click()
        await expect(review.getByRole('alert').first()).toBeVisible()
        const cancel = review.getByRole('button', { name: 'Annuler' })
        await expectWithin(cancel, review, `Annuler · ${label}`)
        await expectWithin(review.getByRole('button', { name: 'Commiter quand même' }), review, `Commiter quand même · ${label}`)
        await cancel.click({ timeout: 2_000 })
        await expect(cancel).toBeHidden()
        await spaces.getByRole('button', { name: /Atelier/ }).click()
      }
    }
  } finally {
    await app.close()
  }
})

for (const withProject of [false, true]) {
  for (const density of DENSITIES) test(`les vues principales ne défilent pas quand leur contenu tient (${withProject ? 'avec' : 'sans'} projet, ${density})`, async ({ profileDir }) => {
    const repo = join(profileDir, 'projet')
    execFileSync('git', ['init', '-q', '-b', 'main', repo])
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'init'])
    const config = join(profileDir, 'config', 'workflow-ultimate')
    mkdirSync(config, { recursive: true })
    writeFileSync(join(config, 'settings.json'), JSON.stringify({ orcaImport: { seen: true }, appearance: { density } }))
    const app = await _electron.launch(electronOptions(profileDir))
    try {
      const page = await app.firstWindow()
      if (withProject) {
        await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
        await page.reload()
        await page.getByRole('treeitem').first().click()
      }
      const { width, height } = withProject ? TALL_WINDOW : MAIN_WINDOW
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setSize(size.width, size.height), { width, height })
      await expect.poll(() => page.evaluate(() => innerHeight)).toBeLessThanOrEqual(height)
      const spaces = page.getByRole('navigation', { name: 'Espaces de travail' })
      for (const theme of MAIN_THEMES) {
        await chooseTheme(page, theme)
        for (const view of withProject ? VIEWS_WITH_PROJECT : MAIN_VIEWS) {
          await spaces.getByRole('button', { name: new RegExp(view) }).click()
          expect(await scrollbars(page.locator('.shell-center'), LONG_VIEWS), `${view} · ${theme}`).toEqual([])
        }
        await spaces.getByRole('button', { name: /Atelier/ }).click()
      }
    } finally {
      await app.close()
    }
  })
}

import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { builtInThemes, defaultThemeId, WCAG_AA_NORMAL_TEXT_CONTRAST } from '../../src/shared/theme-settings'
import { contrast } from '../../src/renderer/modules/shell/theme'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

test('applique les thèmes Lac Rouge, conserve le choix et affiche le focus clavier', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    const root = page.locator('html')
    await expect(root).toHaveAttribute('data-theme', 'lac-rouge-jour')
    await expect(page.getByRole('img', { name: 'Workflow Ultimate' })).toHaveJSProperty('complete', true)
    await expect(page.getByRole('img', { name: 'Workflow Ultimate' })).not.toHaveJSProperty('naturalWidth', 0)
    await expect(root).toHaveCSS('background-color', 'rgb(255, 250, 251)')
    const themes = page.getByRole('button', { name: 'Thèmes', exact: true })
    await page.getByRole('button', { name: 'Tâches', exact: true }).focus()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Ville', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(themes).toBeFocused()
    await expect(themes).toHaveCSS('outline-width', '2px')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Lac Rouge, nuit', exact: true }).click()
    await expect(root).toHaveAttribute('data-theme', 'lac-rouge-nuit')
    await expect(root).toHaveCSS('background-color', 'rgb(25, 14, 23)')
    await page.reload()
    await expect(root).toHaveAttribute('data-theme', 'lac-rouge-nuit')
    await page.getByRole('button', { name: /^Commandes/ }).click()
    await expect(page.getByRole('option', { name: 'Design system', exact: true })).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('édite et échange les thèmes personnels sans remplacer le thème actif en cas d’erreur', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    const root = page.locator('html')
    await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
    const editor = page.getByRole('region', { name: 'Thèmes' })
    await editor.getByRole('button', { name: 'Créer un thème' }).click()
    await expect(editor.getByRole('button', { name: 'Nouveau thème', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await editor.getByRole('button', { name: 'Lac Rouge, nuit', exact: true }).click()
    await editor.getByRole('button', { name: 'Dupliquer' }).click()
    await editor.getByRole('textbox', { name: 'Nom', exact: true }).fill('Aube')
    await editor.getByRole('button', { name: 'Renommer' }).click()
    await expect(editor.getByRole('button', { name: 'Aube', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await editor.getByLabel('Fond', { exact: true }).fill('#fdeef1')
    await expect(root).toHaveCSS('background-color', 'rgb(253, 238, 241)')
    await expect(editor.getByText('Contraste du texte inférieur à 4,5:1.')).toBeVisible()

    const exportedPath = join(profileDir, 'theme.json')
    await app.evaluate(({ session }, path) => {
      session.defaultSession.once('will-download', (_event, item) => item.setSavePath(path))
    }, exportedPath)
    await editor.getByRole('button', { name: 'Exporter en JSON' }).click()
    await expect.poll(async () => {
      try {
        return JSON.parse(await readFile(exportedPath, 'utf8'))
      } catch {
        return null
      }
    }).toMatchObject({ name: 'Aube', scheme: 'dark', colors: { panel: '#fdeef1' } })

    const importer = editor.locator('input[type=file]')
    await importer.setInputFiles({
      name: 'invalide.json', mimeType: 'application/json', buffer: Buffer.from('{ "colors": {} }'),
    })
    await expect(editor.getByRole('alert')).toContainText('Thème invalide')
    await expect(editor.getByRole('button', { name: 'Aube', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(root).toHaveCSS('background-color', 'rgb(253, 238, 241)')

    await editor.getByRole('button', { name: 'Supprimer' }).click()
    await expect(root).toHaveAttribute('data-theme', 'lac-rouge-jour')
    await expect(editor.getByRole('button', { name: 'Aube', exact: true })).toHaveCount(0)
    await importer.setInputFiles(exportedPath)
    await expect(editor.getByRole('button', { name: 'Aube', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(root).toHaveCSS('background-color', 'rgb(253, 238, 241)')
    await page.reload()
    await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
    await expect(editor.getByRole('button', { name: 'Aube', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(root).toHaveCSS('background-color', 'rgb(253, 238, 241)')
  } finally {
    await app.close()
  }
})

test('migre le choix du profil précédent vers les réglages de l’application', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.evaluate(() => localStorage.setItem('wu.app-theme', 'dark'))
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'lac-rouge-nuit')
    await expect.poll(() => page.evaluate(() => localStorage.getItem('wu.app-theme'))).toBeNull()
    const preferences = JSON.parse(await readFile(join(profileDir, 'config', 'workflow-ultimate', 'settings.json'), 'utf8'))
    expect(preferences.theme).toEqual({ active: 'lac-rouge-nuit', custom: [] })
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'lac-rouge-nuit')
  } finally {
    await app.close()
  }
})

test('un changement de disposition préserve les thèmes récupérés sur disque', async ({ profileDir }) => {
  const file = join(profileDir, 'config', 'workflow-ultimate', 'settings.json')
  const [day, night] = builtInThemes
  const clair = { ...day, id: 'clair-personnel' }
  const sombre = { ...night, id: 'sombre-personnel', colors: { ...night.colors, fg: '#ffeaff' } }
  const previousColors = Object.fromEntries(Object.entries(sombre.colors).filter(([token]) => token !== 'panel'))
  const invalide = { ...day, id: 'theme-invalide', colors: { ...day.colors, fg: 'rouge' } }
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({
    theme: {
      active: 'theme-disparu',
      custom: [clair, invalide, { ...sombre, colors: { ...previousColors, obsolete: '#aaaaaa' } }],
    },
  }))
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.evaluate(async () => {
      const { layout, keybindings } = await window.wu.invoke('settings:get', {})
      await window.wu.invoke('settings:set', {
        layout: { ...layout, right: { ...layout.right, visible: false } },
        keybindings,
      })
    })
    const saved = JSON.parse(await readFile(file, 'utf8'))
    expect(saved.layout.right.visible).toBe(false)
    expect(saved.theme).toEqual({ active: defaultThemeId, custom: [clair, sombre] })
  } finally {
    await app.close()
  }
})


test('les 16 couleurs ANSI du terminal restent lisibles sur le fond réellement composé', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.evaluate(() => {
      // Le rendu DOM expose les couleurs effectivement appliquées aux cellules SGR.
      const getContext = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
        return type.startsWith('webgl') ? null : Reflect.apply(getContext, this, [type, ...args])
      } as typeof getContext
    })
    await page.getByRole('button', { name: 'Terminal dans projet' }).click()
    const terminal = page.locator('.terminal-host')
    await expect(terminal.locator('.xterm-rows')).toHaveCount(1)
    const id = (await terminal.getAttribute('data-terminal-id'))!
    const sgr = Array.from({ length: 16 }, (_, index) => {
      const code = index < 8 ? 30 + index : 90 + index - 8
      return String.raw`\033[${code}mX${index}\033[0m ${index === 7 ? '\\n' : ''}`
    }).join('')
    await page.evaluate(({ id, sgr }) => window.wu.invoke('terminal:write', {
      id, data: "printf '\\n" + sgr + "\\n'\n",
    }), { id, sgr })

    const atelier = page.getByRole('button', { name: 'Atelier', exact: true })
    let previous: string[] = []
    for (const theme of builtInThemes) {
      await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
      await page.getByRole('button', { name: theme.name, exact: true }).click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme.id)
      await atelier.click()
      await expect(terminal).toHaveAttribute('data-terminal-id', id)
      await expect(terminal.locator('.xterm-screen')).toBeVisible()
      const cells = terminal.locator('.xterm-rows span').filter({ hasText: /^X\d+$/ })
      await expect(cells).toHaveCount(16)
      let palette: string[] = []
      await expect.poll(async () => {
        palette = await cells.evaluateAll((elements) => elements.flatMap((cell) => {
          // xterm peut remplacer des cellules pendant le premier redimensionnement de l’onglet.
          const channels = getComputedStyle(cell).color.match(/^rgb\((\d+), (\d+), (\d+)\)$/)?.slice(1)
          return channels ? ['#' + channels.map((channel) => Number(channel).toString(16).padStart(2, '0')).join('')] : []
        }))
        return { colors: new Set(palette).size, updated: palette.join() !== previous.join() }
      }, { message: theme.name }).toEqual({ colors: 16, updated: true })
      previous = palette
      const png = (await terminal.screenshot()).toString('base64')
      const backgrounds = await app.evaluate(({ nativeImage }, png) => {
        const image = nativeImage.createFromBuffer(Buffer.from(png, 'base64'))
        const { width, height } = image.getSize()
        const bitmap = image.toBitmap()
        const samples = [0.4, 0.6, 0.9].map((fraction) => {
          const offset = (Math.floor(height * fraction) * width + Math.floor(width * 0.8)) * 4
          return '#' + [2, 1, 0].map((channel) => bitmap[offset + channel]!.toString(16).padStart(2, '0')).join('')
        })
        return samples
      }, png)
      expect(new Set(backgrounds).size, 'le dégradé reste visible dans le terminal').toBeGreaterThan(1)
      for (const background of backgrounds) {
        for (const color of [...palette, theme.colors.fg]) {
          expect(contrast(color, background), `${theme.name} ${color} sur ${background}`)
            .toBeGreaterThanOrEqual(WCAG_AA_NORMAL_TEXT_CONTRAST)
        }
      }
    }
  } finally {
    await app.close()
  }
})

test('règle le fond, les opacités et la neige et retrouve ces choix à la relance', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    const themes = page.getByRole('button', { name: 'Thèmes', exact: true })
    const appearance = page.getByRole('region', { name: 'Fond et tuiles' })
    await themes.click()
    await expect(appearance.getByRole('button', { name: 'Lac', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(appearance.getByRole('slider', { name: 'Opacité des terminaux' })).toHaveValue('74')
    const panels = appearance.getByRole('slider', { name: 'Opacité des panneaux' })
    await expect(panels).toHaveValue('78')
    await appearance.getByRole('button', { name: 'Brume', exact: true }).click()
    await panels.press('End')
    await appearance.getByRole('checkbox', { name: 'Fond vivant' }).uncheck()
    const snow = appearance.getByRole('combobox', { name: 'Neige' })
    await expect(snow).toHaveValue('auto')
    await snow.selectOption('always')
    await expect(page.locator('.shell-snow')).toHaveCount(1)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(page.locator('.shell-snow')).toHaveCount(0)
    await page.reload()
    await themes.click()
    await expect(appearance.getByRole('button', { name: 'Brume', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(panels).toHaveValue('100')
    await expect(appearance.getByRole('checkbox', { name: 'Fond vivant' })).not.toBeChecked()
    await expect(snow).toHaveValue('always')

    await page.evaluate(async () => {
      const settings = await window.wu.invoke('settings:get', {})
      await window.wu.invoke('settings:set', {
        ...settings, appearance: { background: 'derive', panelOpacity: -1 },
      })
    })
    await page.reload()
    await themes.click()
    await expect(appearance.getByRole('button', { name: 'Dérive', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(panels).toHaveValue('100')
    await expect(snow).toHaveValue('always')
  } finally {
    await app.close()
  }
})

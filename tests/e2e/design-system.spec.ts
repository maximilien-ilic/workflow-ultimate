import { execFileSync } from 'node:child_process'
import { watch } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { builtInThemes, defaultThemeId, WCAG_AA_NORMAL_TEXT_CONTRAST } from '../../src/shared/theme-settings'
import { contrast } from '../../src/renderer/modules/shell/theme'
import { _electron, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

async function sampleTerminal(app: ElectronApplication, terminal: Locator, ink?: string) {
  const png = (await terminal.screenshot({ animations: 'disabled' })).toString('base64')
  return app.evaluate(({ nativeImage }, { png, ink }) => {
    const image = nativeImage.createFromBuffer(Buffer.from(png, 'base64'))
    const { width, height } = image.getSize()
    const bitmap = image.toBitmap()
    const backgrounds = [0.4, 0.6, 0.9].map((fraction) => {
      const offset = (Math.floor(height * fraction) * width + Math.floor(width * 0.8)) * 4
      return '#' + [2, 1, 0].map((channel) => bitmap[offset + channel]!.toString(16).padStart(2, '0')).join('')
    })
    if (!ink) return { backgrounds }
    const rgb = Number.parseInt(ink.slice(1), 16)
    // La sortie des commandes de ce test occupe le haut de l’écran.
    const glyphs = bitmap.subarray(0, width * Math.min(height, 180) * 4)
    for (let offset = 0; offset < glyphs.length; offset += 4) {
      if ((glyphs.readUInt32LE(offset) & 0xffffff) === rgb) return { backgrounds, paintedInk: true }
    }
    return { backgrounds, paintedInk: false }
  }, { png, ink })
}

// Plusieurs fonds portent le nom du thème dont ils viennent.
function chooseTheme(page: Page, name: string) {
  return page.getByRole('region', { name: 'Choisir un thème' }).getByRole('button', { name, exact: true }).click()
}

test('applique les thèmes Lac Rouge, conserve le choix et affiche le focus clavier', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    const root = page.locator('html')
    await expect(root).toHaveAttribute('data-theme', 'lac-rouge-jour')
    const logo = page.getByRole('button', { name: 'Ouvrir l’accueil' }).locator('img')
    await expect(logo).toHaveJSProperty('complete', true)
    await expect(logo).not.toHaveJSProperty('naturalWidth', 0)
    await expect(root).toHaveCSS('background-color', 'rgb(255, 250, 251)')
    const themes = page.getByRole('button', { name: 'Thèmes', exact: true })
    await page.getByRole('button', { name: 'Tâches', exact: true }).focus()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Navigateur', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Mission', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Ville', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Mémoire', exact: true })).toBeFocused()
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
  // Sept thèmes à faire défiler : sur un runner chargé, les 30 s par défaut ne suffisent pas.
  test.slow()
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
      await chooseTheme(page, theme.name)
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
      const { backgrounds } = await sampleTerminal(app, terminal)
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
    await expect(appearance.getByRole('button', { name: 'Selon le thème', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(appearance.getByRole('slider', { name: 'Opacité des terminaux' })).toHaveValue('74')
    const panels = appearance.getByRole('slider', { name: 'Opacité des panneaux' })
    await expect(panels).toHaveValue('78')
    await appearance.getByRole('button', { name: 'Brume', exact: true }).click()
    await panels.press('End')
    await appearance.getByRole('checkbox', { name: 'Fond vivant' }).uncheck()
    const snow = appearance.getByRole('combobox', { name: 'Neige' })
    await expect(snow).toHaveValue('auto')
    await snow.selectOption('always')
    await expect(page.locator('.shell-effect[data-effect=snow]')).toHaveCount(1)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(page.locator('.shell-effect[data-effect=snow]')).toHaveCount(0)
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

test('regroupe les écritures des trois curseurs et conserve les derniers réglages à la relance', async ({ profileDir }) => {
  const file = join(profileDir, 'config', 'workflow-ultimate', 'settings.json')
  await mkdir(dirname(file), { recursive: true })
  const app = await _electron.launch(electronOptions(profileDir))
  let writes = 0
  const watcher = watch(dirname(file), (event, name) => {
    if (event === 'rename' && name === 'settings.json') writes++
  })
  try {
    const page = await app.firstWindow()
    await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
    // Une seule tâche : le main regroupe les écritures dans une fenêtre de 250 ms qui repart à chaque réglage.
    // Étalée sur plusieurs images, la rafale se coupe en deux écritures dès qu'une image dure plus que cette fenêtre (#431).
    await page.evaluate(() => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      for (let step = 1; step <= 6; step++) {
        for (const [id, start] of [['panelOpacity', 78], ['terminalOpacity', 74], ['effectIntensity', 60]] as const) {
          const slider = document.querySelector<HTMLInputElement>(`#${id}`)!
          setValue.call(slider, String(start + step))
          slider.dispatchEvent(new Event('input', { bubbles: true }))
          if (slider.getAttribute('aria-valuetext') !== `${start + step} %`) {
            throw new Error(`La valeur affichée du curseur ${id} n’a pas suivi le déplacement`)
          }
        }
      }
    })
    await expect(page.locator('.shell')).toHaveCSS('--panel-opacity', '84%')
    await expect.poll(() => writes).toBeGreaterThan(0)
    expect(JSON.parse(await readFile(file, 'utf8')).appearance).toMatchObject({
      panelOpacity: 84, terminalOpacity: 80, effectIntensity: 66,
    })
    expect(writes).toBe(1)

    const slider = page.getByRole('slider', { name: 'Intensité de l’effet' })
    await slider.press('ArrowRight')
    await chooseTheme(page, 'Verre')
    await page.getByRole('checkbox', { name: 'Fond vivant' }).uncheck()
    await slider.press('ArrowRight')
    await page.getByRole('button', { name: 'Atelier', exact: true }).click()
  } finally {
    watcher.close()
    await app.close()
  }

  const relaunched = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await relaunched.firstWindow()
    await expect(page.locator('html')).toHaveAttribute('data-skin', 'glass')
    await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
    await expect(page.getByRole('slider', { name: 'Opacité des panneaux' })).toHaveValue('84')
    await expect(page.getByRole('slider', { name: 'Opacité des terminaux' })).toHaveValue('80')
    await expect(page.getByRole('slider', { name: 'Intensité de l’effet' })).toHaveValue('68')
    await expect(page.getByRole('checkbox', { name: 'Fond vivant' })).not.toBeChecked()
  } finally {
    await relaunched.close()
  }
})

test('un thème apporte son fond, son effet, son arrondi et son habillage, sauf choix contraire', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const root = page.locator('html')
    const background = page.locator('.shell-landscape')
    const effect = page.locator('.shell-effect')
    const appearance = page.getByRole('region', { name: 'Fond et tuiles' })
    await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
    await chooseTheme(page, 'Synthwave')
    await expect(root).toHaveAttribute('data-skin', 'neon')
    await expect(root).toHaveCSS('--radius', '6px')
    await expect(background).toHaveAttribute('data-background', 'horizon')
    await expect(effect).toHaveAttribute('data-effect', 'stars')
    await expect(appearance.getByRole('button', { name: 'Horizon néon' })).toHaveCount(0)

    await page.getByRole('button', { name: 'Dupliquer' }).click()
    await expect(root).toHaveAttribute('data-skin', 'neon')
    await expect(background).toHaveAttribute('data-background', 'horizon')

    await chooseTheme(page, 'Sakura')
    await expect(root).toHaveAttribute('data-skin', 'soft')
    await expect(effect).toHaveAttribute('data-effect', 'petals')
    await appearance.getByRole('button', { name: 'Brume', exact: true }).click()
    await expect(background).toHaveAttribute('data-background', 'brume')
    const choice = appearance.getByRole('combobox', { name: 'Effet' })
    await choice.selectOption('Pluie')
    await expect(effect).toHaveAttribute('data-effect', 'rain')
    await expect(appearance.getByRole('combobox', { name: 'Neige' })).toBeDisabled()
    await appearance.getByRole('slider', { name: 'Intensité de l’effet' }).press('End')
    await choice.selectOption('Aucun')
    await expect(effect).toHaveCount(0)
    await page.reload()
    await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
    await expect(choice).toHaveValue('none')
    await expect(appearance.getByRole('slider', { name: 'Intensité de l’effet' })).toHaveValue('100')
    await choice.selectOption('Selon le thème')
    await expect(effect).toHaveAttribute('data-effect', 'petals')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(effect).toHaveCount(0)

    await chooseTheme(page, 'Lac Rouge, nuit')
    await expect(root).not.toHaveAttribute('data-skin')
    await expect(root).toHaveCSS('--radius', '14px')
    // Néon et HUD gardent la police de base de l’appli (choix de l’utilisateur).
    const space = page.getByRole('button', { name: 'Thèmes', exact: true })
    const font = await space.evaluate((element) => getComputedStyle(element).font)
    for (const name of ['Néon', 'HUD']) {
      await chooseTheme(page, name)
      await expect(space).toHaveCSS('font', font)
    }
  } finally {
    await app.close()
  }
})

test('Verre respecte l’opacité des panneaux sous les reflets', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
    await chooseTheme(page, 'Verre')
    const slider = page.getByRole('slider', { name: 'Opacité des panneaux' })
    await page.locator('.shell').evaluate((shell) => {
      const probe = document.createElement('div')
      probe.id = 'glass-probe'
      probe.style.cssText = 'position:fixed; inset:0 auto auto 0; z-index:9999; pointer-events:none;'
      const tile = document.createElement('div')
      tile.className = 'shell-tile'
      tile.style.cssText = 'width:100px; height:100px; border:0; border-radius:0; box-shadow:none;'
      probe.append(tile)
      shell.append(probe)
    })
    const probe = page.locator('#glass-probe')
    const sample = async (background: string) => {
      await probe.evaluate((element, color) => { element.style.backgroundColor = color }, background)
      const png = (await probe.screenshot({ scale: 'css' })).toString('base64')
      return app.evaluate(({ nativeImage }, data) => {
        const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
        const bitmap = image.toBitmap()
        return [5, 50, 95].map((x) => bitmap[(x * image.getSize().width + x) * 4 + 2]!)
      }, png)
    }
    for (const [key, opacity] of [['Home', 74], ['End', 100]] as const) {
      await slider.press(key)
      await expect(slider).toHaveValue(String(opacity))
      const black = await sample('black')
      const white = await sample('white')
      for (const [i, level] of white.entries()) {
        const measured = 100 * (1 - (level - black[i]!) / 255)
        expect(measured).toBeCloseTo(opacity, 0)
      }
      expect(black[0]).not.toBe(black[1])
    }
  } finally {
    await app.close()
  }
})

test('Verre peint les ombres aux bords du conteneur défilant', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
    await chooseTheme(page, 'Verre')
    await expect(page.locator('html')).toHaveAttribute('data-skin', 'glass')

    const checkShadow = async (x: number, y: number) => {
      const clip = { x: Math.floor(x), y: Math.floor(y), width: 1, height: 1 }
      const withShadow = await page.screenshot({ clip })
      const withoutShadow = await page.screenshot({ clip, style: '.theme-editor .shell-tile { box-shadow: none !important; }' })
      expect(withShadow.equals(withoutShadow), `ombre peinte en (${clip.x}, ${clip.y})`).toBe(false)
    }
    const catalog = page.getByRole('region', { name: 'Choisir un thème' })
    const editor = page.getByRole('region', { name: 'Modifier le thème' })
    const workspace = page.getByRole('region', { name: 'Thèmes', exact: true })
    await workspace.evaluate((element) => { element.scrollTop = 0 })
    const left = (await catalog.boundingBox())!
    const right = (await editor.boundingBox())!
    await checkShadow(left.x - 5, left.y + 32)
    await checkShadow(right.x + right.width + 5, right.y + 32)

    await workspace.evaluate((element) => { element.scrollTop = element.scrollHeight })
    const bottom = (await catalog.boundingBox())!
    await checkShadow(bottom.x + bottom.width / 2, bottom.y + bottom.height + 5)
  } finally {
    await app.close()
  }
})

test('le terminal WebGL garde le fond translucide au changement de thème à chaud', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch(electronOptions(profileDir, { SHELL: '/bin/bash' }))
  try {
    const page = await app.firstWindow()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    const open = page.getByRole('button', { name: 'Terminal dans projet', exact: true })
    await open.click()
    const live = page.locator('.terminal-host').nth(0)
    await expect(live.locator('.xterm-screen canvas')).toHaveCount(2)
    const liveId = (await live.getAttribute('data-terminal-id'))!
    await open.click()
    const ended = page.locator('.terminal-host').nth(1)
    await expect(ended.locator('.xterm-screen canvas')).toHaveCount(2)
    const endedId = (await ended.getAttribute('data-terminal-id'))!
    const write = (id: string, data: string) => page.evaluate(
      ({ id, data }) => window.wu.invoke('terminal:write', { id, data }), { id, data },
    )
    const screen = (id: string) => page.evaluate((id) =>
      (window as unknown as { __wuTerminalText: (id: string) => string }).__wuTerminalText(id), id)
    const marker = '██████'
    await write(liveId, `printf '%s\\n' '${marker}'\n`)
    await write(endedId, `printf '%s\\n' '${marker}'; exit\n`)
    await expect.poll(() => screen(liveId)).toContain(marker)
    await expect.poll(() => screen(endedId)).toContain('[processus terminé, code 0]')

    const check = async (terminal: Locator, dark: boolean) => {
      await expect(terminal).toBeVisible()
      const ink = dark ? '#fdeef1' : '#331820'
      const { backgrounds, paintedInk } = await sampleTerminal(app, terminal, ink)
      expect(backgrounds.every((color) => contrast(ink, color) >= WCAG_AA_NORMAL_TEXT_CONTRAST),
        backgrounds.join(', ')).toBe(true)
      expect(paintedInk, `le WebGL affiche le texte en ${ink}`).toBe(true)
      return backgrounds
    }
    const switchTheme = async (scheme: string) => {
      await page.keyboard.press('Control+Shift+P')
      const search = page.getByRole('combobox', { name: 'Rechercher une commande' })
      await search.fill('Passer au thème ' + scheme)
      await search.press('Enter')
      await expect(page.locator('html')).toHaveCSS('color-scheme', scheme === 'sombre' ? 'dark' : 'light')
    }
    const tabs = page.getByRole('tab', { name: 'projet', exact: true })
    await check(ended, false)
    await switchTheme('sombre') // Le terminal terminé est visible, le vivant est masqué.
    const darkSurface = await check(ended, true)
    await tabs.nth(0).click()
    await check(live, true)

    await switchTheme('clair') // Le vivant est visible, le terminal terminé est masqué.
    await check(live, false)
    await tabs.nth(1).click()
    await check(ended, false)

    await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
    await page.getByRole('button', { name: 'Lac Rouge, nuit', exact: true }).click()
    await page.keyboard.press('Escape') // Le changement a lieu pendant que les deux terminaux sont masqués.
    await check(ended, true)
    await tabs.nth(0).click()
    await check(live, true)
    await write(liveId, "printf 'encore-%s\\n' vivant\n")
    await expect.poll(() => screen(liveId)).toContain('encore-vivant')
    expect(new Set(darkSurface).size, 'le terminal laisse voir le dégradé').toBeGreaterThan(1)
  } finally {
    await app.close()
  }
})

test('le fil projet ▸ branche reste lisible avec l’habillage HUD à 1 280 px', async ({ profileDir }) => {
  const repo = join(profileDir, 'alpha')
  // Une branche très longue force la troncature : c'est elle qui doit céder, pas le projet.
  execFileSync('git', ['init', '-q', '-b', `feat/7-export-${'x'.repeat(120)}`, repo])
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1280, 800))
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Thèmes', exact: true }).click()
    await chooseTheme(page, 'HUD')
    await page.getByRole('button', { name: 'Atelier', exact: true }).click()
    const project = page.getByLabel('Projet et branche').locator('strong')
    await expect(project).toHaveText('alpha')
    expect(await project.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  } finally {
    await app.close()
  }
})

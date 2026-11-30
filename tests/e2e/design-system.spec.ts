import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { builtInThemes, defaultThemeId } from '../../src/shared/theme-settings'
import { _electron, expect, test } from '@playwright/test'

test('applique les thèmes Lac Rouge, conserve le choix et affiche le focus clavier', async () => {
  const info = test.info()
  const app = await _electron.launch({
    args: ['out/main/index.js', `--user-data-dir=${info.outputPath('profile')}`],
    env: {
      ...process.env,
      XDG_CONFIG_HOME: info.outputPath('config'),
      XDG_DATA_HOME: info.outputPath('data'),
    },
  })
  try {
    const page = await app.firstWindow()
    const root = page.locator('html')
    await expect(root).toHaveAttribute('data-theme', 'lac-rouge-jour')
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

test('édite et échange les thèmes personnels sans remplacer le thème actif en cas d’erreur', async () => {
  const info = test.info()
  const app = await _electron.launch({
    args: ['out/main/index.js', `--user-data-dir=${info.outputPath('profile')}`],
    env: {
      ...process.env,
      XDG_CONFIG_HOME: info.outputPath('config'),
      XDG_DATA_HOME: info.outputPath('data'),
    },
  })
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

    const exportedPath = info.outputPath('theme.json')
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

test('migre le choix du profil précédent vers les réglages de l’application', async () => {
  const info = test.info()
  const app = await _electron.launch({
    args: ['out/main/index.js', `--user-data-dir=${info.outputPath('profile')}`],
    env: {
      ...process.env,
      XDG_CONFIG_HOME: info.outputPath('config'),
      XDG_DATA_HOME: info.outputPath('data'),
    },
  })
  try {
    const page = await app.firstWindow()
    await page.evaluate(() => localStorage.setItem('wu.app-theme', 'dark'))
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'lac-rouge-nuit')
    await expect.poll(() => page.evaluate(() => localStorage.getItem('wu.app-theme'))).toBeNull()
    const preferences = JSON.parse(await readFile(info.outputPath('config', 'workflow-ultimate', 'settings.json'), 'utf8'))
    expect(preferences.theme).toEqual({ active: 'lac-rouge-nuit', custom: [] })
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'lac-rouge-nuit')
  } finally {
    await app.close()
  }
})

test('un changement de disposition préserve les thèmes récupérés sur disque', async () => {
  const info = test.info()
  const file = info.outputPath('config', 'workflow-ultimate', 'settings.json')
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
  const app = await _electron.launch({
    args: ['out/main/index.js', `--user-data-dir=${info.outputPath('profile')}`],
    env: {
      ...process.env,
      XDG_CONFIG_HOME: info.outputPath('config'),
      XDG_DATA_HOME: info.outputPath('data'),
    },
  })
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

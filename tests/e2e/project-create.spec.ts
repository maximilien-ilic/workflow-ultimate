import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { _electron, expect, type ElectronApplication } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, stdio: 'pipe' }).toString().trim()

// Le sélecteur de dossier du système n'est pas pilotable : il répond le dossier donné.
const chooseFolder = (app: ElectronApplication, path: string) =>
  app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog
  }, path)

test('un dossier sans dépôt propose « Initialiser un dépôt Git ici », sans rien commiter', async ({ profileDir }) => {
  const folder = join(profileDir, 'CV_Stage')
  mkdirSync(folder)
  writeFileSync(join(folder, 'cv.txt'), 'mon cv')
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await chooseFolder(app, folder)
    await page.getByRole('button', { name: 'Ajouter un dépôt…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Initialiser un dépôt Git' })
    await expect(dialog).toContainText('Rien n’est commité')
    await expect(page.getByText('n\'est pas un dépôt git')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Initialiser un dépôt Git ici' }).click()
    await expect(page.getByRole('treeitem', { name: 'CV_Stage', exact: true })).toBeVisible()
    expect(git(folder, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(git(folder, 'status', '--porcelain')).toBe('?? cv.txt')
    expect(() => git(folder, 'rev-parse', '--verify', 'HEAD')).toThrow()
  } finally {
    await app.close()
  }
})

test('« Nouveau projet… » crée le dossier, git init, le gabarit non commité, puis ajoute le projet', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.getByRole('button', { name: 'Nouveau projet…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Nouveau projet' })
    await expect(dialog.getByLabel('Dossier parent')).toHaveValue(join(profileDir, 'home', 'orca', 'projects'))
    await dialog.getByLabel('Nom du projet').fill('a/b')
    await dialog.getByRole('button', { name: 'Créer le projet' }).click()
    await expect(dialog.getByRole('alert')).toContainText('Nom de projet invalide')

    await dialog.getByLabel('Nom du projet').fill('mon-appli')
    await dialog.getByRole('button', { name: 'Créer le projet' }).click()
    await expect(page.getByRole('treeitem', { name: 'mon-appli', exact: true })).toBeVisible()

    const folder = join(profileDir, 'home', 'orca', 'projects', 'mon-appli')
    expect(git(folder, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(readFileSync(join(folder, 'CLAUDE.md'), 'utf8')).toContain('@AGENTS.md')
    expect(existsSync(join(folder, 'docs/SPEC.md'))).toBe(true)
    expect(() => git(folder, 'rev-parse', '--verify', 'HEAD')).toThrow()

    await page.getByRole('button', { name: 'Nouveau projet…' }).click()
    await dialog.getByLabel('Nom du projet').fill('brouillon')
    await dialog.getByRole('button', { name: 'Annuler' }).click()
    await expect(dialog).toBeHidden()
    await page.keyboard.press('Control+Shift+p')
    await page.getByRole('combobox', { name: 'Rechercher une commande' }).fill('Nouveau projet')
    await page.getByRole('option', { name: 'Nouveau projet…' }).click()
    // Rouvert, le formulaire repart à neuf : ni nom saisi ni erreur de la fois précédente.
    await expect(dialog).toBeVisible()
    await expect(dialog.getByLabel('Nom du projet')).toHaveValue('')
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await dialog.getByLabel('Nom du projet').fill('mon-appli')
    await expect(dialog.getByLabel('Nom du projet')).toHaveValue('mon-appli')
    await dialog.getByRole('button', { name: 'Créer le projet' }).click()
    await expect(dialog.getByRole('alert')).toContainText('existe déjà')
    expect(readFileSync(join(folder, 'AGENTS.md'), 'utf8')).toContain('mon-appli')
  } finally {
    await app.close()
  }
})

test('un dossier parent situé dans un dépôt propose d’ajouter ce dépôt', async ({ profileDir }) => {
  const outer = join(profileDir, 'outer')
  mkdirSync(outer)
  git(outer, 'init', '-qb', 'main')
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.getByRole('button', { name: 'Nouveau projet…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Nouveau projet' })
    await dialog.getByLabel('Dossier parent').fill(outer)
    await dialog.getByLabel('Nom du projet').fill('imbrique')
    await dialog.getByRole('button', { name: 'Créer le projet' }).click()
    await expect(dialog.getByRole('alert')).toContainText(`dépôt ${outer}`)
    expect(existsSync(join(outer, 'imbrique'))).toBe(false)
    await dialog.getByRole('button', { name: 'Ajouter le dépôt parent' }).click()
    await expect(page.getByRole('treeitem', { name: 'outer', exact: true })).toBeVisible()
  } finally {
    await app.close()
  }
})

test('un sous-dossier d’un dépôt propose le dépôt parent au lieu de l’ajouter en silence', async ({ profileDir }) => {
  const repo = join(profileDir, 'depot')
  const sub = join(repo, 'src')
  mkdirSync(sub, { recursive: true })
  git(repo, 'init', '-qb', 'main')
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await chooseFolder(app, sub)
    await page.getByRole('button', { name: 'Ajouter un dépôt…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Initialiser un dépôt Git' })
    await expect(dialog).toContainText(`dépôt ${repo}`)
    await expect(page.getByRole('treeitem')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Initialiser quand même ici' }).click()
    await expect(page.getByRole('treeitem', { name: 'src', exact: true })).toBeVisible()
    expect(git(sub, 'rev-parse', '--show-toplevel')).toBe(sub)
  } finally {
    await app.close()
  }
})

test('Échap et Annuler sont ignorés tant que la création n’est pas finie', async ({ profileDir }) => {
  // Un faux git ralentit `git init` pour tenir la création en cours le temps de l'essai.
  const bin = join(profileDir, 'bin')
  mkdirSync(bin)
  const real = execFileSync('which', ['git']).toString().trim()
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *" init "*) sleep 2;; esac\nexec ${real} "$@"\n`)
  chmodSync(join(bin, 'git'), 0o755)
  const app = await _electron.launch(electronOptions(profileDir, { PATH: `${bin}:${process.env.PATH}` }))
  try {
    const page = await app.firstWindow()
    await page.getByRole('button', { name: 'Nouveau projet…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Nouveau projet' })
    await dialog.getByLabel('Nom du projet').fill('lent')
    await dialog.getByRole('button', { name: 'Créer le projet' }).click()
    await expect(dialog.getByRole('button', { name: 'Annuler' })).toBeDisabled()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
    await expect(dialog).toBeVisible()
    await expect(page.getByRole('treeitem', { name: 'lent', exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(dialog).toBeHidden()
  } finally {
    await app.close()
  }
})

test('pendant l’inspection du parent, les champs sont figés et la confirmation vise le dépôt affiché', async ({ profileDir }) => {
  // Un faux git ralentit l'inspection (rev-parse) tant que le drapeau existe.
  const bin = join(profileDir, 'bin')
  const slow = join(profileDir, 'lent')
  mkdirSync(bin)
  const real = execFileSync('which', ['git']).toString().trim()
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *rev-parse*) [ -f ${slow} ] && sleep 0.5;; esac\nexec ${real} "$@"\n`)
  chmodSync(join(bin, 'git'), 0o755)
  const repo = join(profileDir, 'depot')
  mkdirSync(repo)
  git(repo, 'init', '-qb', 'main')
  const app = await _electron.launch(electronOptions(profileDir, { PATH: `${bin}:${process.env.PATH}` }))
  try {
    const page = await app.firstWindow()
    await page.getByRole('button', { name: 'Nouveau projet…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Nouveau projet' })
    await dialog.getByLabel('Dossier parent').fill(repo)
    await dialog.getByLabel('Nom du projet').fill('fige')
    writeFileSync(slow, '')
    await dialog.getByRole('button', { name: 'Créer le projet' }).click()
    for (const field of ['Dossier parent', 'Nom du projet']) await expect(dialog.getByLabel(field)).toBeDisabled()
    await expect(dialog.getByLabel('Ajouter le gabarit minimal', { exact: false })).toBeDisabled()
    await expect(dialog.getByRole('alert')).toContainText(`dépôt ${repo}`, { timeout: 15_000 })
    await dialog.getByRole('button', { name: 'Créer quand même ici' }).click()
    await expect(page.getByRole('treeitem', { name: 'fige', exact: true })).toBeVisible({ timeout: 15_000 })
    expect(existsSync(join(repo, 'fige', '.git'))).toBe(true)
  } finally {
    await app.close()
  }
})

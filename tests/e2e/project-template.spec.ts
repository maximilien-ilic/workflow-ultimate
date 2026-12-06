import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-tpl-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd }).toString().trim()

function makeRepo(entry?: string, name = 'projet') {
  const repo = join(dir, name)
  mkdirSync(repo)
  git(repo, 'init', '-qb', 'main')
  git(repo, 'config', 'user.name', 'Test')
  git(repo, 'config', 'user.email', 't@example.com')
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }))
  if (entry) writeFileSync(join(repo, entry), 'existant\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'Initial')
  return repo
}

async function launch(repo: string) {
  const app = await _electron.launch(electronOptions(dir))
  const page = await app.firstWindow()
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  return { app, page }
}

test('propose le gabarit à l’ajout d’un projet sans fichier d’entrée et le crée sur une branche', async () => {
  const repo = makeRepo()
  const { app, page } = await launch(repo)
  try {
    const dialog = page.getByRole('region', { name: 'Gabarit du projet' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('list', { name: 'Fichiers proposés' }).getByRole('listitem')).toHaveText([
      'AGENTS.md', 'CLAUDE.md', 'docs/SPEC.md', '.claude/settings.json',
    ])
    expect(existsSync(join(repo, 'AGENTS.md'))).toBe(false)
    await dialog.getByRole('button', { name: 'Créer la branche' }).click()
    await expect(dialog.getByRole('status')).toContainText('chore/structure-projet')
    const worktree = git(repo, 'worktree', 'list', '--porcelain').split('\n')
      .find((line, index, lines) => lines[index + 2] === 'branch refs/heads/chore/structure-projet')!.slice('worktree '.length)
    expect(readFileSync(join(worktree, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n')
    expect(git(worktree, 'status', '--porcelain')).toBe('')
    expect(existsSync(join(repo, 'AGENTS.md'))).toBe(false)
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
  } finally {
    await app.close()
  }
})

test('ne propose rien quand un fichier d’entrée existe', async () => {
  const withEntry = makeRepo('CLAUDE.md')
  const first = await launch(withEntry)
  try {
    await expect(first.page.getByRole('treeitem', { selected: true })).toBeVisible()
    await expect(first.page.getByRole('region', { name: 'Gabarit du projet' })).toBeHidden()
  } finally {
    await first.app.close()
  }
})

test('« Plus tard » laisse le dépôt intact', async () => {
  const repo = makeRepo()
  const { app, page } = await launch(repo)
  try {
    const dialog = page.getByRole('region', { name: 'Gabarit du projet' })
    await dialog.getByRole('button', { name: 'Plus tard' }).click()
    await expect(dialog).toBeHidden()
    expect(git(repo, 'branch', '--list', 'chore/*')).toBe('')
    expect(git(repo, 'status', '--porcelain')).toBe('')
  } finally {
    await app.close()
  }
})

type Gate = { release: (id: string) => Promise<void>; waiting: (id: string) => Promise<number> }

// Chaque aperçu reste en attente côté main jusqu'à ce que le test libère son projet.
async function gatePreviews(app: ElectronApplication): Promise<Gate> {
  await app.evaluate(({ ipcMain }) => {
    const pending: { projectId: string; release: () => void }[] = []
    Object.assign(globalThis, {
      waitingPreviews: (projectId: string) => pending.filter((item) => item.projectId === projectId).length,
      releasePreviews: (projectId: string) => pending.filter((item) => item.projectId === projectId).forEach((item) => item.release()),
    })
    ipcMain.removeHandler('projects:templatePreview')
    ipcMain.handle('projects:templatePreview', (_event, { projectId }: { projectId: string }) =>
      new Promise((resolve) => pending.push({
        projectId,
        release: () => resolve({ entryMissing: true, files: ['AGENTS.md'], testCommand: null }),
      })))
  })
  type Globals = { releasePreviews: (id: string) => void; waitingPreviews: (id: string) => number }
  return {
    release: (id) => app.evaluate((_electron, projectId) => (globalThis as unknown as Globals).releasePreviews(projectId), id),
    waiting: (id) => app.evaluate((_electron, projectId) => (globalThis as unknown as Globals).waitingPreviews(projectId), id),
  }
}

const addProjects = (page: Page, paths: string[]) => page.evaluate(async (list) => {
  const added = []
  for (const path of list) added.push(await window.wu.invoke('projects:add', { path }))
  return added.map((project) => (project as { id: string }).id)
}, paths)

test('une réponse tardive ne remplace ni l’aperçu demandé ensuite ni le projet visé par « Créer la branche »', async () => {
  const alpha = makeRepo(undefined, 'alpha')
  const beta = makeRepo(undefined, 'beta')
  const app = await _electron.launch(electronOptions(dir))
  try {
    const page = await app.firstWindow()
    const gate = await gatePreviews(app)
    const ids = await addProjects(page, [alpha, beta])
    await page.reload()
    const tree = page.getByRole('tree', { name: 'Projets et worktrees' })
    // Les aperçus automatiques d'alpha puis de beta restent en attente ; on demande ensuite celui de beta.
    const worktrees = tree.getByRole('treeitem', { level: 2 })
    await worktrees.nth(0).click()
    await worktrees.nth(1).click()
    await page.keyboard.press('Control+Shift+P')
    const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
    await palette.getByRole('combobox').fill('Proposer le gabarit du projet')
    await palette.getByRole('combobox').press('Enter')
    await expect.poll(() => gate.waiting(ids[1]!)).toBe(2) // aperçu automatique, puis demande manuelle
    await gate.release(ids[1]!)
    const dialog = page.getByRole('region', { name: 'Gabarit du projet' })
    await expect(dialog.getByRole('heading')).toHaveText('Gabarit du projet beta')
    await gate.release(ids[0]!)
    await page.waitForTimeout(300) // laisse à la réponse tardive le temps d'arriver
    await expect(dialog.getByRole('heading')).toHaveText('Gabarit du projet beta')
    expect(await page.evaluate(() => localStorage.getItem('wu.template-proposed'))).toBeNull()
    await dialog.getByRole('button', { name: 'Créer la branche' }).click()
    await expect(dialog.getByRole('status')).toContainText('chore/structure-')
    expect(git(beta, 'branch', '--list', 'chore/*')).not.toBe('')
    expect(git(alpha, 'branch', '--list', 'chore/*')).toBe('')
  } finally {
    await app.close()
  }
})

test('une réponse automatique tardive est écartée quand le nouveau projet n’a aucun aperçu à proposer', async () => {
  const alpha = makeRepo(undefined, 'alpha')
  const beta = makeRepo(undefined, 'beta')
  const app = await _electron.launch(electronOptions(dir))
  try {
    const page = await app.firstWindow()
    const gate = await gatePreviews(app)
    const ids = await addProjects(page, [alpha, beta])
    const proposed = JSON.stringify([ids[1]]) // beta a déjà reçu sa proposition : aucun aperçu automatique
    await page.evaluate((value) => localStorage.setItem('wu.template-proposed', value), proposed)
    await page.reload()
    await expect.poll(() => gate.waiting(ids[0]!)).toBe(1) // l'aperçu automatique d'alpha reste en attente
    await page.getByRole('tree', { name: 'Projets et worktrees' }).getByRole('treeitem', { level: 2 }).nth(1).click()
    await gate.release(ids[0]!)
    await page.waitForTimeout(300) // laisse à la réponse tardive le temps d'arriver
    await expect(page.getByRole('region', { name: 'Gabarit du projet' })).toBeHidden()
    expect(await page.evaluate(() => localStorage.getItem('wu.template-proposed'))).toBe(proposed)
  } finally {
    await app.close()
  }
})

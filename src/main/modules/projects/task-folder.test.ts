import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  ensureTaskFolder as createFolder, MAX_PROGRESS_LINE, readProgressLine, readTaskSpec, taskFolderSlug,
} from './task-folder'

const { afterReadDir } = vi.hoisted(() => ({ afterReadDir: vi.fn() }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    readdir: async (path: string, options?: { withFileTypes: true }) => {
      const entries = options ? await fs.readdir(path, options) : await fs.readdir(path)
      afterReadDir()
      return entries
    },
  }
})

let root: string
let worktree: string
const ensureTaskFolder = (tree: string, branch: string, task: Parameters<typeof createFolder>[2], roots?: string[]) =>
  createFolder(tree, branch, task, join(root, 'git'), roots)
const task = { title: 'Dossier par tâche', body: 'Créer le dossier.', issueUrl: 'https://github.com/o/r/issues/471' }
const branch = 'feat/471-dossier-par-tache'

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'wu-task-folder-')))
  worktree = join(root, 'worktree')
  mkdirSync(worktree)
  mkdirSync(join(root, 'git'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('déduit le nom du dossier de la branche, sans son préfixe de type', () => {
  expect(taskFolderSlug('feat/471-dossier-par-tache')).toBe('471-dossier-par-tache')
  expect(taskFolderSlug('feat/Tâche #3 !')).toBe('tache-3')
  expect(taskFolderSlug('///')).toBe('tache')
})

it('crée specs/NNN-slug avec spec, plan et progression, puis le réutilise', async () => {
  const folder = await ensureTaskFolder(worktree, branch, task)
  expect(folder).toBe('specs/001-471-dossier-par-tache')
  const read = (name: string) => readFileSync(join(worktree, folder, name), 'utf8')
  expect(read('spec.md')).toBe('# Dossier par tâche\n\nhttps://github.com/o/r/issues/471\n\nCréer le dossier.\n')
  expect(read('plan.md')).toMatch(/^# Plan/)
  expect(read('progress.md').split('\n')[0]).toBe('À faire : pas encore commencé')
  writeFileSync(join(worktree, folder, 'plan.md'), 'écrit par l’agent')
  await expect(ensureTaskFolder(worktree, branch, task)).resolves.toBe(folder)
  expect(read('plan.md')).toBe('écrit par l’agent')
})

it('continue la numérotation au-delà des dossiers de tous les worktrees du projet', async () => {
  const other = join(root, 'autre')
  mkdirSync(join(worktree, 'specs/004-ancienne'), { recursive: true })
  mkdirSync(join(other, 'specs/011-en-cours'), { recursive: true })
  writeFileSync(join(worktree, 'specs/099-fichier'), '')
  await expect(ensureTaskFolder(worktree, 'feat/x', { title: 'X', body: '' }, [worktree, other]))
    .resolves.toBe('specs/012-x')
})

it('refuse d’écrire quand specs est un lien symbolique vers l’extérieur', async () => {
  const outside = join(root, 'dehors')
  mkdirSync(outside)
  symlinkSync(outside, join(worktree, 'specs'))
  await expect(ensureTaskFolder(worktree, branch, task)).rejects.toThrow('lien symbolique')
  await expect(readProgressLine(worktree, branch)).resolves.toBeNull()
})

it('lit seulement la première ligne de progress.md, bornée', async () => {
  const folder = await ensureTaskFolder(worktree, branch, task)
  const file = join(worktree, folder, 'progress.md')
  writeFileSync(file, 'En cours : plan écrit\n\n## Journal\n- 10:00 début\n')
  await expect(readProgressLine(worktree, branch)).resolves.toBe('En cours : plan écrit')
  writeFileSync(file, 'x'.repeat(1_000_000))
  await expect(readProgressLine(worktree, branch)).resolves.toHaveLength(MAX_PROGRESS_LINE)
  writeFileSync(file, '\n\n')
  await expect(readProgressLine(worktree, branch)).resolves.toBeNull()
})

it('ne suit pas un progress.md ou un dossier lié hors du worktree', async () => {
  const folder = await ensureTaskFolder(worktree, branch, task)
  const secret = join(root, 'secret.txt')
  writeFileSync(secret, 'secret')
  rmSync(join(worktree, folder, 'progress.md'))
  symlinkSync(secret, join(worktree, folder, 'progress.md'))
  await expect(readProgressLine(worktree, branch)).resolves.toBeNull()

  const outside = join(root, 'dehors')
  mkdirSync(outside)
  writeFileSync(join(outside, 'progress.md'), 'fuite')
  writeFileSync(join(outside, 'spec.md'), 'fuite')
  rmSync(join(worktree, folder), { recursive: true })
  symlinkSync(outside, join(worktree, folder))
  await expect(readProgressLine(worktree, branch)).resolves.toBeNull()
  await expect(readTaskSpec(worktree, branch)).resolves.toBeNull()
})

it('renvoie une spec bornée, ou null sans dossier', async () => {
  await expect(readTaskSpec(worktree, branch)).resolves.toBeNull()
  const folder = await ensureTaskFolder(worktree, branch, { ...task, body: 'y'.repeat(100_000) })
  const spec = await readTaskSpec(worktree, branch)
  expect(spec?.text).toMatch(/^# Dossier par tâche/)
  expect(spec!.text.length).toBeLessThanOrEqual(20_000)
  expect(folder).toContain('471')
})

it('répare un dossier partiel au réessai sans remplacer le travail existant', async () => {
  const folder = 'specs/001-471-dossier-par-tache'
  mkdirSync(join(worktree, folder), { recursive: true })
  writeFileSync(join(worktree, folder, 'spec.md'), 'Spec conservée')

  await expect(ensureTaskFolder(worktree, branch, task)).resolves.toBe(folder)
  expect(readFileSync(join(worktree, folder, 'spec.md'), 'utf8')).toBe('Spec conservée')
  expect(readFileSync(join(worktree, folder, 'plan.md'), 'utf8')).toMatch(/^# Plan/)
  expect(readFileSync(join(worktree, folder, 'progress.md'), 'utf8')).toMatch(/^À faire/)
})

it('attribue des numéros distincts aux créations concurrentes et conserve le compteur après retrait', async () => {
  const other = join(root, 'autre')
  mkdirSync(other)
  const roots = [worktree, other]
  const results = await Promise.all([
    ensureTaskFolder(worktree, branch, task, roots),
    ensureTaskFolder(other, 'feat/autre', task, roots),
  ])
  expect(results.map((folder) => folder.slice(6, 9)).sort()).toEqual(['001', '002'])

  rmSync(other, { recursive: true })
  rmSync(join(worktree, 'specs'), { recursive: true })
  await expect(ensureTaskFolder(worktree, 'feat/suivante', task, [worktree])).resolves.toBe('specs/003-suivante')
})

it('garde la lecture dans specs si le chemin change après le listage', async () => {
  const folder = await ensureTaskFolder(worktree, branch, task)
  const replacement = join(root, 'replacement')
  mkdirSync(join(replacement, folder.slice(6)), { recursive: true })
  writeFileSync(join(replacement, folder.slice(6), 'progress.md'), 'autre dossier')
  afterReadDir.mockImplementationOnce(() => {
    renameSync(join(worktree, 'specs'), join(worktree, 'original'))
    symlinkSync(replacement, join(worktree, 'specs'))
  })

  expect(await readProgressLine(worktree, branch)).not.toBe('autre dossier')
})

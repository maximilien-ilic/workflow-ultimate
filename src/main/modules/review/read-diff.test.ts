import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readReviewDiff, unchangedReviewFiles } from './read-diff'

let dir: string
let repo: string
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString()
const lines = (count: number, change: (n: number) => string | null = (n) => `ligne ${n}`) =>
  Array.from({ length: count }, (_, index) => change(index + 1)).filter((line) => line !== null).join('\n') + '\n'
const RENAMED = 'contenu assez long pour être reconnu comme renommé\n'.repeat(5)

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-read-diff-')))
  repo = join(dir, 'app')
  mkdirSync(repo)
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'code.txt'), lines(10))
  writeFileSync(join(repo, 'ancien.txt'), RENAMED)
  git('add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base')
  git('switch', '-q', '-c', 'feat/x')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('ancre chaque hunk sur ses lignes avant et après, décalage compris', async () => {
  writeFileSync(join(repo, 'code.txt'), lines(10, (n) => (n === 2 ? null : n === 8 ? 'ligne 8\najout A\najout B' : `ligne ${n}`)))
  const { diff, size, omittedFiles } = await readReviewDiff(repo)
  expect(omittedFiles).toEqual([])
  expect(size).toBe('small')
  expect(diff).toHaveLength(1)
  expect(diff[0]!.path).toBe('code.txt')
  // Ligne 2 supprimée, puis deux lignes ajoutées après l'ancienne ligne 8 (devenue la ligne 7).
  expect(diff[0]!.hunks).toEqual([
    { before: { start: 2, count: 1 }, after: { start: 1, count: 0 } },
    { before: { start: 8, count: 0 }, after: { start: 8, count: 2 } },
  ])
  expect(diff[0]!.patch).toMatch(/^Fichier du diff : "code\.txt"\n@@ -2 \+1,0 @@/)
})

it('suit un fichier renommé et modifié sous son nouveau nom', async () => {
  git('mv', 'ancien.txt', 'nouveau.txt')
  writeFileSync(join(repo, 'nouveau.txt'), RENAMED + 'fin\n')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'renommage')
  const { diff } = await readReviewDiff(repo)
  expect(diff.map(({ path, oldPath, hunks }) => ({ path, oldPath, hunks }))).toEqual([
    { path: 'nouveau.txt', oldPath: 'ancien.txt', hunks: [{ before: { start: 5, count: 0 }, after: { start: 6, count: 1 } }] },
  ])
})

it('écarte un renommage sans ligne modifiée et un fichier binaire, avec leur raison', async () => {
  git('mv', 'ancien.txt', 'nouveau.txt')
  writeFileSync(join(repo, 'image.bin'), Buffer.from([0, 1, 2, 0, 255]))
  const { diff, omittedFiles } = await readReviewDiff(repo)
  expect(diff).toEqual([])
  expect(omittedFiles.map(({ path }) => path).sort()).toEqual(['image.bin', 'nouveau.txt'])
  expect(omittedFiles.find(({ path }) => path === 'nouveau.txt')!.reason).toBe('Aucune ligne modifiée')
})

it('ne garde ancrés que les fichiers inchangés depuis la lecture du diff', async () => {
  writeFileSync(join(repo, 'code.txt'), lines(10, (n) => (n === 3 ? 'modifiée' : `ligne ${n}`)))
  writeFileSync(join(repo, 'neuf.txt'), 'nouveau\n')
  const { diff } = await readReviewDiff(repo)
  const paths = new Set(['code.txt', 'neuf.txt'])
  expect(await unchangedReviewFiles(repo, diff, paths)).toEqual(paths)

  writeFileSync(join(repo, 'code.txt'), lines(10, (n) => (n === 3 ? 'encore modifiée' : `ligne ${n}`)))
  expect(await unchangedReviewFiles(repo, diff, paths)).toEqual(new Set(['neuf.txt']))
  expect(await unchangedReviewFiles(repo, diff, new Set(['neuf.txt']))).toEqual(new Set(['neuf.txt']))
})

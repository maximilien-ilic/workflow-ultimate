import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readWorktreeFile, writeWorktreeFile } from './worktree-files'

let repo: string
beforeEach(() => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), 'wu-worktree-files-')))
  mkdirSync(join(repo, 'src'))
  writeFileSync(join(repo, 'src', 'a.ts'), 'const a = 1\n')
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))

it('lit un fichier texte du worktree', async () => {
  expect(await readWorktreeFile(repo, 'src/a.ts')).toEqual({ binary: false, content: 'const a = 1\n' })
})

it('signale un fichier binaire sans son contenu', async () => {
  writeFileSync(join(repo, 'img.bin'), Buffer.from([1, 0, 2]))
  expect(await readWorktreeFile(repo, 'img.bin')).toEqual({ binary: true, content: '' })
})

it('refuse un chemin hors du worktree, dans .git ou un lien symbolique', async () => {
  symlinkSync('/etc/hostname', join(repo, 'lien'))
  await expect(readWorktreeFile(repo, '../x')).rejects.toThrow('hors du worktree')
  await expect(readWorktreeFile(repo, '.git/config')).rejects.toThrow('hors du worktree')
  await expect(readWorktreeFile(repo, 'lien')).rejects.toThrow()
  await expect(writeWorktreeFile(repo, 'lien', 'x')).rejects.toThrow()
})

it('écrit un fichier existant et ne crée pas de fichier', async () => {
  await writeWorktreeFile(repo, 'src/a.ts', 'const a = 2\n')
  expect(readFileSync(join(repo, 'src', 'a.ts'), 'utf8')).toBe('const a = 2\n')
  await expect(writeWorktreeFile(repo, 'src/neuf.ts', 'x')).rejects.toThrow()
})

it('refuse un contenu trop gros', async () => {
  await expect(writeWorktreeFile(repo, 'src/a.ts', 'x'.repeat(2 * 1024 * 1024 + 1))).rejects.toThrow('trop gros')
})

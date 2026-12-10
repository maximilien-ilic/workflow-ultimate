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

it('refuse un dossier parent qui est un lien symbolique, sans toucher sa cible', async () => {
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'wu-outside-')))
  try {
    writeFileSync(join(outside, 'secret'), 'intact')
    symlinkSync(outside, join(repo, 'dossier'))
    await expect(readWorktreeFile(repo, 'dossier/secret')).rejects.toThrow('hors du worktree')
    await expect(writeWorktreeFile(repo, 'dossier/secret', 'x')).rejects.toThrow('hors du worktree')
    expect(readFileSync(join(outside, 'secret'), 'utf8')).toBe('intact')
  } finally {
    rmSync(outside, { recursive: true, force: true })
  }
})

it('refuse d’écraser un fichier devenu trop gros sur le disque', async () => {
  const grown = 'x'.repeat(2 * 1024 * 1024 + 1)
  writeFileSync(join(repo, 'src', 'a.ts'), grown)
  await expect(writeWorktreeFile(repo, 'src/a.ts', 'court')).rejects.toThrow('trop gros')
  expect(readFileSync(join(repo, 'src', 'a.ts'), 'utf8')).toBe(grown)
})

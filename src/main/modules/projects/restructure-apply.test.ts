import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MigrationRow } from '../../../shared/ipc'
import { applyRestructure } from './restructure-apply'

let dir: string
let repo: string
let workspaces: string
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, stdio: 'pipe' }).toString().trim()
const write = (path: string, content = 'x\n') => {
  mkdirSync(join(repo, path, '..'), { recursive: true })
  writeFileSync(join(repo, path), content)
}
const commitAll = () => {
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'maj')
}
const row = (overrides: Partial<MigrationRow> = {}): MigrationRow =>
  ({ oldPath: 'notes/plan.md', newPath: 'docs/plan.md', role: 'product', referrers: ['README.md'], ...overrides })
const published = vi.fn(async () => 'https://github.com/o/r/pull/1')
const head = () => git(repo, 'rev-parse', 'HEAD')
const apply = (...rows: MigrationRow[]) => applyRestructure(repo, workspaces, head(), rows, published)

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-restructure-')))
  repo = join(dir, 'app')
  workspaces = join(dir, 'workspaces')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.name', 't')
  git(repo, 'config', 'user.email', 't@t')
  write('README.md', 'Le plan : notes/plan.md\n')
  write('notes/plan.md', '# Plan\n')
  write('notes/vieux.md', 'périmé\n')
  commitAll()
  published.mockClear()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('applyRestructure', () => {
  it('déplace le fichier et met à jour le référent dans un seul commit, sur une branche dédiée', async () => {
    const result = await apply(row())
    expect(result.branch).toBe('chore/restructure-icm')
    expect(readFileSync(join(result.worktreePath, 'docs/plan.md'), 'utf8')).toBe('# Plan\n')
    expect(existsSync(join(result.worktreePath, 'notes/plan.md'))).toBe(false)
    expect(readFileSync(join(result.worktreePath, 'README.md'), 'utf8')).toBe('Le plan : docs/plan.md\n')
    expect(git(result.worktreePath, 'rev-list', '--count', 'main..HEAD')).toBe('1')
    expect(git(result.worktreePath, 'status', '--porcelain')).toBe('')
    expect(result.files.sort()).toEqual(['README.md', 'docs/plan.md'])
  })

  it('met à jour un lien ./ vers un sous-dossier, avec ancre, après application', async () => {
    write('docs/index.md', '[guide](./guides/usage.md) et [ancre](./guides/usage.md#début)\n')
    write('docs/guides/usage.md', '# Usage\n')
    commitAll()
    const result = await apply(row({ oldPath: 'docs/guides/usage.md', newPath: 'docs/usage.md', referrers: ['docs/index.md'] }))
    expect(readFileSync(join(result.worktreePath, 'docs/index.md'), 'utf8')).toBe('[guide](./usage.md) et [ancre](./usage.md#début)\n')
  })

  it('met à jour un lien ./ vers un dossier masqué après application', async () => {
    write('docs/index.md', '[guide](./.guides/usage.md#début)\n')
    write('docs/.guides/usage.md', '# Usage\n')
    commitAll()
    const result = await apply(row({ oldPath: 'docs/.guides/usage.md', newPath: 'docs/usage.md', referrers: ['docs/index.md'] }))
    expect(readFileSync(join(result.worktreePath, 'docs/index.md'), 'utf8')).toBe('[guide](./usage.md#début)\n')
  })

  it('ne modifie ni la branche ni les fichiers du dépôt principal', async () => {
    write('README.md', 'brouillon non commité\n')
    await apply(row({ referrers: [] }))
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('brouillon non commité\n')
    expect(existsSync(join(repo, 'notes/plan.md'))).toBe(true)
    expect(existsSync(join(repo, 'docs'))).toBe(false)
  })

  it('range un fichier mort dans _archive/ sans rien supprimer', async () => {
    const result = await apply(row({ oldPath: 'notes/vieux.md', newPath: '_archive/notes/vieux.md', role: 'dead', referrers: [] }))
    expect(readFileSync(join(result.worktreePath, '_archive/notes/vieux.md'), 'utf8')).toBe('périmé\n')
    expect(git(result.worktreePath, 'diff', '--name-status', '-M', 'main', 'HEAD')).toBe('R100\tnotes/vieux.md\t_archive/notes/vieux.md')
  })

  it('ne retient que les lignes reçues : les autres fichiers restent en place', async () => {
    const result = await apply(row({ referrers: [] }))
    expect(existsSync(join(result.worktreePath, 'notes/vieux.md'))).toBe(true)
  })

  it('ouvre la PR et renvoie son adresse', async () => {
    const result = await apply(row())
    expect(published).toHaveBeenCalledWith(result.worktreePath, 'chore/restructure-icm', expect.stringContaining('ICM'), expect.stringContaining('notes/plan.md'))
    expect(result).toMatchObject({ pullRequestUrl: 'https://github.com/o/r/pull/1', pullRequestError: null })
  })

  it('garde la branche à relire quand la PR ne s’ouvre pas', async () => {
    published.mockRejectedValueOnce(new Error('Poussez le commit'))
    const result = await apply(row())
    expect(result).toMatchObject({ pullRequestUrl: null, pullRequestError: 'Poussez le commit' })
    expect(git(repo, 'branch', '--list', 'chore/restructure-icm')).toContain('chore/restructure-icm')
  })

  it('prend un nom libre quand la branche existe déjà', async () => {
    await apply(row({ referrers: [] }))
    expect((await apply(row({ oldPath: 'notes/vieux.md', newPath: 'docs/vieux.md', referrers: [] }))).branch)
      .toBe('chore/restructure-icm-2')
  })

  it.each([
    ['un lien symbolique', () => symlinkSync('plan.md', join(repo, 'notes/lien.md')), row({ oldPath: 'notes/lien.md' })],
    ['un dossier de destination lien symbolique', () => symlinkSync(dir, join(repo, 'docs')), row()],
    ['un chemin hors du dépôt', () => write('notes/extra.md'), { ...row(), newPath: '../dehors.md' }],
    ['une destination qui existe déjà', () => write('docs/Plan.md'), row()],
  ])('refuse %s et ne laisse ni branche ni worktree', async (_, setup, bad) => {
    setup()
    commitAll()
    await expect(apply(bad)).rejects.toThrow()
    expect(git(repo, 'branch', '--list')).toBe('* main')
    expect(git(repo, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1)
    expect(existsSync(workspaces) ? git(repo, 'worktree', 'list') : '').not.toContain('restructure')
  })

  it('n’écrit rien hors du worktree quand la destination passe par un lien symbolique', async () => {
    const outside = join(dir, 'dehors')
    mkdirSync(outside)
    symlinkSync(outside, join(repo, 'docs'))
    commitAll()
    await expect(apply(row())).rejects.toThrow()
    expect(existsSync(join(outside, 'plan.md'))).toBe(false)
  })

  it('refuse une carte analysée sur une autre révision et ne laisse rien', async () => {
    const analysed = head()
    write('notes/plan.md', '# Plan modifié après l’analyse\n')
    commitAll()
    await expect(applyRestructure(repo, workspaces, analysed, [row()], published)).rejects.toThrow(/base a changé/)
    expect(git(repo, 'branch', '--list')).toBe('* main')
    expect(published).not.toHaveBeenCalled()
  })

  it('refuse deux destinations qui se recouvrent et ne déplace rien', async () => {
    await expect(apply(row({ newPath: 'cible/plan.md' }), row({ oldPath: 'notes/vieux.md', newPath: 'cible', referrers: [] })))
      .rejects.toThrow(/recouvre/)
    expect(git(repo, 'branch', '--list')).toBe('* main')
  })

  it('refuse un référent non UTF-8 sans le réécrire ni laisser de branche', async () => {
    const bytes = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, ...Buffer.from('notes/plan.md\n')])
    writeFileSync(join(repo, 'README.md'), bytes)
    commitAll()
    await expect(apply(row())).rejects.toThrow(/UTF-8/)
    expect(git(repo, 'branch', '--list')).toBe('* main')
  })

  it('garde l’octet d’ordre (BOM) et les fins de ligne d’un référent réécrit', async () => {
    writeFileSync(join(repo, 'README.md'), '\uFEFFLe plan : notes/plan.md\r\n')
    commitAll()
    const result = await apply(row())
    expect(readFileSync(join(result.worktreePath, 'README.md'), 'utf8')).toBe('\uFEFFLe plan : docs/plan.md\r\n')
  })

  // Un hook post-checkout joue le rôle d'un fichier qui change de nature après la vérification de la base.
  const afterCheckout = (script: string) => {
    const hook = join(repo, '.git/hooks/post-checkout')
    writeFileSync(hook, `#!/bin/sh\n${script}\n`, { mode: 0o755 })
  }

  it('ne suit pas un référent devenu lien symbolique dans le worktree', async () => {
    const outside = join(dir, 'dehors.md')
    writeFileSync(outside, 'ne pas toucher : notes/plan.md\n')
    afterCheckout(`[ -f README.md ] && rm README.md && ln -s '${outside}' README.md; exit 0`)
    await expect(apply(row())).rejects.toThrow(/README\.md/)
    expect(readFileSync(outside, 'utf8')).toBe('ne pas toucher : notes/plan.md\n')
    expect(git(repo, 'branch', '--list')).toBe('* main')
  })

  it('refuse un référent dont l’inode est partagé avec un fichier hors du worktree', async () => {
    const outside = join(dir, 'dehors.md')
    writeFileSync(outside, 'ne pas toucher : notes/plan.md\n')
    afterCheckout(`[ -f README.md ] && rm README.md && ln '${outside}' README.md; exit 0`)
    await expect(apply(row())).rejects.toThrow(/README\.md/)
    expect(readFileSync(outside, 'utf8')).toBe('ne pas toucher : notes/plan.md\n')
    expect(git(repo, 'branch', '--list')).toBe('* main')
  })

  it('refuse un référent devenu trop gros dans le worktree', async () => {
    afterCheckout('[ -f README.md ] && head -c 1100000 /dev/zero | tr "\\0" "a" >> README.md; exit 0')
    await expect(apply(row())).rejects.toThrow(/README\.md/)
    expect(git(repo, 'branch', '--list')).toBe('* main')
  })

  it('refuse une carte vide', async () => {
    await expect(apply()).rejects.toThrow(/aucune ligne/i)
  })
})

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureDirectory, writeNew, writeOnBranch } from './project-branch'

// Git isolé de la configuration de la machine. runGit retire les variables GIT_* : pour ses appels,
// HOME et XDG_CONFIG_HOME temporaires écartent la configuration globale, et l'identité vient du dépôt.
const isolateGit = (home: string) => {
  const env = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', HOME: home, XDG_CONFIG_HOME: join(home, '.config') }
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
}
let dir: string
let root: string
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString().trim()

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-project-branch-')))
  isolateGit(dir)
  root = join(dir, 'racine')
  mkdirSync(root)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

describe('ensureDirectory', () => {
  it('crée les dossiers manquants un par un, en ignorant « . » et les barres en trop', async () => {
    expect(await ensureDirectory(root, './docs//specs/001')).toBe(true)
    expect(existsSync(join(root, 'docs/specs/001'))).toBe(true)
    expect(await ensureDirectory(root, 'docs/specs')).toBe(true)
  })

  it('refuse un segment « .. » avant de créer le moindre dossier', async () => {
    expect(await ensureDirectory(root, 'docs/specs/../../../dehors')).toBe(false)
    expect(existsSync(join(root, 'docs'))).toBe(false)
    expect(existsSync(join(dir, 'dehors'))).toBe(false)
  })

  it('refuse un lien symbolique sur le chemin, même vers un dossier existant', async () => {
    const outside = join(dir, 'dehors')
    mkdirSync(outside)
    symlinkSync(outside, join(root, 'lien'))
    expect(await ensureDirectory(root, 'lien/sous-dossier')).toBe(false)
    expect(existsSync(join(outside, 'sous-dossier'))).toBe(false)
  })

  it('refuse un lien symbolique plus loin sur le chemin sans créer les dossiers précédents', async () => {
    mkdirSync(join(root, 'docs'))
    symlinkSync(join(dir, 'ailleurs'), join(root, 'docs/lien'))
    expect(await ensureDirectory(root, 'docs/lien/specs')).toBe(false)
    expect(existsSync(join(root, 'docs/lien'))).toBe(false)
    expect(existsSync(join(dir, 'ailleurs'))).toBe(false)
  })

  it.each([
    ['vide', ''],
    ['absolu', '/docs'],
  ])('refuse un chemin %s sans rien créer', async (_label, directory) => {
    expect(await ensureDirectory(root, directory)).toBe(false)
    expect(existsSync(join(root, 'docs'))).toBe(false)
  })

  it('accepte la racine elle-même, comme dirname le donne pour un fichier à la racine', async () => {
    expect(await ensureDirectory(root, '.')).toBe(true)
  })

  it('refuse un fichier à la place d’un dossier', async () => {
    writeFileSync(join(root, 'docs'), 'fichier')
    expect(await ensureDirectory(root, 'docs/specs')).toBe(false)
  })
})

describe('writeNew', () => {
  it('écrit un nouveau fichier mais ne remplace jamais un fichier présent', async () => {
    expect(await writeNew(root, { path: 'docs/a.md', content: 'neuf' })).toBe(true)
    expect(await writeNew(root, { path: 'docs/a.md', content: 'autre' })).toBe(false)
    expect(readFileSync(join(root, 'docs/a.md'), 'utf8')).toBe('neuf')
  })

  it('ignore un fichier dont le dossier parent passe par un lien symbolique', async () => {
    const outside = join(dir, 'dehors')
    mkdirSync(outside)
    symlinkSync(outside, join(root, 'lien'))
    expect(await writeNew(root, { path: 'lien/a.md', content: 'x' })).toBe(false)
    expect(existsSync(join(outside, 'a.md'))).toBe(false)
  })
})

describe('writeOnBranch', () => {
  let repo: string
  let workspaces: string
  const branches = () => git(repo, 'branch', '--format=%(refname:short)').split('\n').sort()
  const write = (files: { path: string; content: string }[]) => writeOnBranch(repo, workspaces, {
    baseRevision: 'main', branch: 'chore/structure', message: 'Ajouter la structure', files,
  })

  beforeEach(() => {
    repo = join(dir, 'depot')
    workspaces = join(dir, 'worktrees')
    mkdirSync(repo)
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'config', 'user.name', 't')
    git(repo, 'config', 'user.email', 't@t')
    writeFileSync(join(repo, 'AGENTS.md'), 'existant\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-qm', 'base')
  })

  it('commite seulement les nouveaux fichiers sur une branche libre, sans toucher le dépôt principal', async () => {
    git(repo, 'branch', 'chore/structure')
    const result = await write([{ path: 'AGENTS.md', content: 'remplacé ?' }, { path: 'docs/SPEC.md', content: 'spec\n' }])
    expect(result.branch).toBe('chore/structure-2')
    expect(result.files).toEqual(['docs/SPEC.md'])
    expect(git(result.worktreePath, 'show', '--name-only', '--format=%s', 'HEAD').split('\n')).toEqual(['Ajouter la structure', '', 'docs/SPEC.md'])
    expect(readFileSync(join(result.worktreePath, 'AGENTS.md'), 'utf8')).toBe('existant\n')
    expect(git(repo, 'branch', '--show-current')).toBe('main')
    expect(existsSync(join(repo, 'docs'))).toBe(false)
  })

  it('retire le worktree et la branche quand aucun fichier n’est nouveau', async () => {
    await expect(write([{ path: 'AGENTS.md', content: 'x' }])).rejects.toThrow('Rien à ajouter')
    expect(branches()).toEqual(['main'])
    expect(git(repo, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1)
  })
})

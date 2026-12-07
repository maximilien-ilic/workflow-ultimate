import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AGENTS_MAX_LINES,
  applyTemplate,
  detectTestCommand,
  planTemplate,
  previewTemplate,
} from './project-template'
import { refReader } from './project-read'
import * as gitEnv from './git-env'
import * as worktrees from './worktrees'

let dir: string
let repo: string
let workspaces: string
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, stdio: 'pipe' }).toString().trim()
const write = (root: string, path: string, content: string) => {
  mkdirSync(join(root, path, '..'), { recursive: true })
  writeFileSync(join(root, path), content)
}
const commitAll = (message: string) => {
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', message)
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-tpl-')))
  repo = join(dir, 'app')
  workspaces = join(dir, 'workspaces')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  // Le commit de l'appli utilise l'identité du dépôt, comme pour l'utilisateur.
  git(repo, 'config', 'user.name', 't')
  git(repo, 'config', 'user.email', 't@t')
  write(repo, 'package.json', JSON.stringify({ name: 'app', scripts: { test: 'vitest run' } }))
  commitAll('init')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('detectTestCommand', () => {
  it.each([
    ['package.json', JSON.stringify({ scripts: { test: 'vitest run' } }), 'npm test'],
    ['package.json', JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }), null],
    ['package.json', '{ pas du json', null],
    ['Cargo.toml', '[package]\nname = "x"\n', 'cargo test'],
    ['go.mod', 'module x\n', 'go test ./...'],
    ['Makefile', 'build:\n\ttrue\ntest:\n\ttrue\n', 'make test'],
    ['Makefile', 'build:\n\ttrue\n', null],
  ])('%s → %s', async (file, content, expected) => {
    const empty = join(dir, 'vide')
    mkdirSync(empty)
    git(empty, 'init', '-q', '-b', 'main')
    write(empty, file, content)
    git(empty, 'add', '-A')
    git(empty, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init')
    expect(await detectTestCommand(refReader(empty, 'HEAD'))).toBe(expected)
  })

  it('renvoie null sans aucun fichier reconnu', async () => {
    expect(await detectTestCommand(async () => null)).toBeNull()
  })
})

describe('planTemplate', () => {
  it('propose les quatre fichiers d’un dépôt sans fichier d’entrée', async () => {
    const files = await planTemplate(repo)
    expect(files.map((file) => file.path)).toEqual(['AGENTS.md', 'CLAUDE.md', 'docs/SPEC.md', '.claude/settings.json'])
  })

  it('garde AGENTS.md sous la limite de lignes et CLAUDE.md pointe vers lui', async () => {
    const files = new Map((await planTemplate(repo)).map((file) => [file.path, file.content]))
    expect(files.get('AGENTS.md')!.trimEnd().split('\n').length).toBeLessThan(AGENTS_MAX_LINES)
    expect(files.get('AGENTS.md')).toContain('`npm test`')
    expect(files.get('CLAUDE.md')).toBe('@AGENTS.md\n')
  })

  it('lance les tests avant un commit d’agent avec la commande détectée', async () => {
    const files = new Map((await planTemplate(repo)).map((file) => [file.path, file.content]))
    const settings = JSON.parse(files.get('.claude/settings.json')!)
    const [rule] = settings.hooks.PreToolUse
    expect(rule.matcher).toBe('Bash')
    expect(rule.hooks[0]).toMatchObject({ type: 'command', if: 'Bash(git commit*)' })
    expect(rule.hooks[0].command).toContain('npm test')
    expect(rule.hooks[0].command).toContain('exit 2')
  })

  it('omet le hook quand aucune commande de test n’est détectée', async () => {
    git(repo, 'rm', '-q', 'package.json')
    commitAll('sans tests')
    const files = await planTemplate(repo)
    expect(files.map((file) => file.path)).toEqual(['AGENTS.md', 'CLAUDE.md', 'docs/SPEC.md'])
    expect(files[0]!.content).toContain('à compléter')
  })

  it('ne propose jamais un fichier déjà présent', async () => {
    write(repo, 'docs/SPEC.md', '# ma spec\n')
    write(repo, '.claude/settings.json', '{}\n')
    expect((await planTemplate(repo)).map((file) => file.path)).toEqual(['AGENTS.md', 'CLAUDE.md'])
  })
})

describe('révision qui reçoit le hook', () => {
  it('garde la révision analysée si la branche de base avance avant la création du worktree', async () => {
    const analyzed = git(repo, 'rev-parse', 'HEAD')
    git(repo, 'switch', '-q', '-c', 'sans-tests')
    git(repo, 'rm', '-q', 'package.json')
    commitAll('sans tests')
    const createWorktree = worktrees.createWorktree
    const spy = vi.spyOn(worktrees, 'createWorktree').mockImplementationOnce((...args) => {
      git(repo, 'branch', '-f', 'main', 'sans-tests')
      return createWorktree(...args)
    })
    try {
      const result = await applyTemplate(repo, workspaces)
      expect(git(result.worktreePath, 'rev-parse', 'HEAD^')).toBe(analyzed)
      expect(result.files).toContain('.claude/settings.json')
    } finally {
      spy.mockRestore()
    }
  })

  it('ignore un package.json présent seulement dans le checkout, pas sur la branche de base', async () => {
    git(repo, 'rm', '-q', 'package.json')
    commitAll('sans tests')
    write(repo, 'package.json', JSON.stringify({ scripts: { test: 'vitest run' } }))
    expect(await previewTemplate(repo)).toMatchObject({ testCommand: null, files: ['AGENTS.md', 'CLAUDE.md', 'docs/SPEC.md'] })
    const result = await applyTemplate(repo, workspaces)
    expect(result.files).not.toContain('.claude/settings.json')
    expect(existsSync(join(result.worktreePath, '.claude'))).toBe(false)
  })

  it('détecte la commande sur la branche de base même si le checkout ne l’a pas', async () => {
    git(repo, 'switch', '-q', '-c', 'sans-tests')
    git(repo, 'rm', '-q', 'package.json')
    commitAll('sans tests')
    expect((await previewTemplate(repo)).testCommand).toBe('npm test')
    const result = await applyTemplate(repo, workspaces)
    expect(result.files).toContain('.claude/settings.json')
  })
})

describe('lectures du dépôt', () => {
  it('ne lit pas un Makefile non régulier du checkout (tube nommé)', async () => {
    git(repo, 'rm', '-q', 'package.json')
    commitAll('sans tests')
    execFileSync('mkfifo', [join(repo, 'Makefile')])
    expect((await previewTemplate(repo)).testCommand).toBeNull()
  })

  it('refuse un lien symbolique suivi par git vers un tube nommé', async () => {
    const fifo = join(dir, 'tube')
    execFileSync('mkfifo', [fifo])
    git(repo, 'rm', '-q', 'package.json')
    symlinkSync(fifo, join(repo, 'Makefile'))
    commitAll('lien')
    expect((await previewTemplate(repo)).testCommand).toBeNull()
  })

  it('ignore un package.json démesuré', async () => {
    write(repo, 'package.json', JSON.stringify({ scripts: { test: 'vitest run' }, bourrage: 'x'.repeat(2 * 1024 * 1024) }))
    commitAll('gros')
    expect((await previewTemplate(repo)).testCommand).toBeNull()
  })
})

describe('previewTemplate', () => {
  it('signale l’absence de fichier d’entrée', async () => {
    expect(await previewTemplate(repo)).toEqual({
      entryMissing: true,
      files: ['AGENTS.md', 'CLAUDE.md', 'docs/SPEC.md', '.claude/settings.json'],
      testCommand: 'npm test',
    })
  })

  it.each(['AGENTS.md', 'CLAUDE.md'])('ne considère pas %s comme manquant s’il existe', async (entry) => {
    write(repo, entry, 'x\n')
    expect((await previewTemplate(repo)).entryMissing).toBe(false)
  })
})

describe('échecs de vérification du gabarit', () => {
  it.each(['rev-parse', 'ls-tree'])('bloque l’aperçu et la création si %s échoue', async (command) => {
    git(repo, 'switch', '-q', '-c', 'locale')
    git(repo, 'switch', '-q', 'main')
    write(repo, 'AGENTS.md', 'sur main\n')
    commitAll('agents')
    git(repo, 'switch', '-q', 'locale')
    const runGit = gitEnv.runGit
    const spy = vi.spyOn(gitEnv, 'runGit').mockImplementation(async (cwd, args, ...rest) => {
      if (args.includes(command) && (command === 'rev-parse' ? args.includes('refs/heads/main^{commit}') : args.includes('AGENTS.md'))) {
        throw new Error('spawn EMFILE')
      }
      return runGit(cwd, args, ...rest)
    })
    try {
      await expect(previewTemplate(repo)).rejects.toThrow(/vérification sur la branche de base n’a pas abouti/)
      await expect(applyTemplate(repo, workspaces)).rejects.toThrow(/vérification sur la branche de base n’a pas abouti/)
      expect(git(repo, 'branch', '--list', 'chore/*')).toBe('')
      expect(existsSync(workspaces)).toBe(false)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('applyTemplate', () => {
  it('commite les gabarits sur une branche dédiée dans un worktree, sans toucher au dépôt', async () => {
    const before = git(repo, 'rev-parse', 'HEAD')
    const result = await applyTemplate(repo, workspaces)
    expect(result.branch).toBe('chore/structure-projet')
    expect(result.files).toEqual(['AGENTS.md', 'CLAUDE.md', 'docs/SPEC.md', '.claude/settings.json'])
    expect(result.worktreePath.startsWith(workspaces)).toBe(true)
    expect(git(result.worktreePath, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('chore/structure-projet')
    expect(git(result.worktreePath, 'status', '--porcelain')).toBe('')
    expect(git(result.worktreePath, 'rev-parse', 'HEAD~1')).toBe(before)
    expect(git(result.worktreePath, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort())
      .toEqual([...result.files].sort())
    expect(readFileSync(join(result.worktreePath, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n')
    // Le dépôt de l'utilisateur : même branche, même commit, aucun fichier ajouté.
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(before)
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    expect(existsSync(join(repo, 'AGENTS.md'))).toBe(false)
    expect(git(repo, 'status', '--porcelain')).toBe('')
  })

  it('n’écrase aucun fichier existant, même non suivi dans le dépôt principal', async () => {
    write(repo, 'docs/SPEC.md', '# spec de l’utilisateur\n')
    const result = await applyTemplate(repo, workspaces)
    expect(result.files).not.toContain('docs/SPEC.md')
    expect(readFileSync(join(repo, 'docs/SPEC.md'), 'utf8')).toBe('# spec de l’utilisateur\n')
    expect(existsSync(join(result.worktreePath, 'docs/SPEC.md'))).toBe(false)
  })

  it('n’écrase pas un fichier présent sur la branche de base mais absent du dépôt principal', async () => {
    git(repo, 'switch', '-q', '-c', 'autre')
    write(repo, 'AGENTS.md', 'sur main\n')
    commitAll('agents')
    git(repo, 'branch', '-f', 'main', 'autre')
    git(repo, 'switch', '-q', '--detach', 'HEAD~1')
    const result = await applyTemplate(repo, workspaces)
    expect(result.files).not.toContain('AGENTS.md')
    expect(readFileSync(join(result.worktreePath, 'AGENTS.md'), 'utf8')).toBe('sur main\n')
  })

  it('prend une autre branche quand la première existe déjà', async () => {
    git(repo, 'branch', 'chore/structure-projet')
    const result = await applyTemplate(repo, workspaces)
    expect(result.branch).toBe('chore/structure-projet-2')
  })

  it('refuse de créer une branche sans rien à ajouter', async () => {
    for (const path of ['AGENTS.md', 'CLAUDE.md', 'docs/SPEC.md', '.claude/settings.json']) write(repo, path, 'x\n')
    commitAll('tout')
    await expect(applyTemplate(repo, workspaces)).rejects.toThrow(/rien à ajouter/i)
    expect(git(repo, 'branch', '--list', 'chore/*')).toBe('')
    expect(git(repo, 'worktree', 'list')).not.toContain('chore')
  })

  it('part de la branche par défaut même si le dépôt principal est sur une autre', async () => {
    git(repo, 'switch', '-q', '-c', 'feat/x')
    write(repo, 'x.txt', 'x')
    commitAll('x')
    const result = await applyTemplate(repo, workspaces)
    expect(existsSync(join(result.worktreePath, 'x.txt'))).toBe(false)
  })
})

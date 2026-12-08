import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyAuditFix, auditProject, BIG_FOLDER_FILES } from './project-audit'
import { entryModes, LS_TREE_BATCH_PATHS } from './project-read'
import * as gitEnv from './git-env'
import { AGENTS_MAX_LINES, templateFiles } from './project-template'
import * as worktrees from './worktrees'

// Une limite de deux fichiers par correction évite de créer des centaines de dossiers pour tester le dépassement.
vi.mock('../../../shared/ipc', async (original) => ({ ...(await original<object>()), MAX_AUDIT_FILES: 2 }))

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
  git(repo, 'commit', '-q', '-m', 'maj')
}
const lines = (count: number) => Array.from({ length: count }, (_, index) => `ligne ${index}`).join('\n') + '\n'
const audit = async () => Object.fromEntries((await auditProject(repo)).map((item) => [item.id, item]))
const bigFolder = (name: string) => {
  for (let index = 0; index < BIG_FOLDER_FILES; index++) write(`${name}/f${index}.ts`)
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-audit-')))
  repo = join(dir, 'app')
  workspaces = join(dir, 'workspaces')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.name', 't')
  git(repo, 'config', 'user.email', 't@t')
  write('package.json', JSON.stringify({ scripts: { test: 'vitest run' } }))
  commitAll()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('auditProject', () => {
  it('liste les sept points, tous manquants, dans un dépôt vide, et reste en lecture seule', async () => {
    const before = git(repo, 'status', '--porcelain')
    const items = await auditProject(repo)
    expect(items.map((item) => item.id)).toEqual(['agents', 'claude', 'nested-agents', 'hard-rules', 'spec', 'task-specs', 'adr'])
    expect(items.filter((item) => !item.ok).map((item) => item.id)).toEqual(
      ['agents', 'claude', 'hard-rules', 'spec', 'task-specs', 'adr'],
    )
    expect(git(repo, 'status', '--porcelain')).toBe(before)
    expect(git(repo, 'branch', '--list')).toBe('* main')
  })

  it('valide un AGENTS.md court et refuse un AGENTS.md trop long sans proposer de le remplacer', async () => {
    write('AGENTS.md', lines(AGENTS_MAX_LINES))
    expect((await audit()).agents).toMatchObject({ ok: true })
    write('AGENTS.md', lines(AGENTS_MAX_LINES + 1))
    const { agents } = await audit()
    expect(agents).toMatchObject({ ok: false, files: [] })
    expect(agents!.detail).toContain(`${AGENTS_MAX_LINES + 1} lignes`)
  })

  it('exige que CLAUDE.md pointe vers AGENTS.md', async () => {
    write('CLAUDE.md', '@AGENTS.md\n')
    expect((await audit()).claude!.ok).toBe(true)
    write('CLAUDE.md', 'des règles à part\n')
    expect((await audit()).claude).toMatchObject({ ok: false, files: [] })
  })

  it('propose un AGENTS.md dans chaque gros dossier le plus profond qui n’en a pas', async () => {
    bigFolder('src/api')
    bigFolder('web')
    for (let index = 0; index < BIG_FOLDER_FILES - 1; index++) write(`petit/f${index}.ts`)
    write('web/AGENTS.md', 'web\n')
    commitAll()
    const { 'nested-agents': nested } = await audit()
    expect(nested).toMatchObject({ ok: false, files: ['src/api/AGENTS.md'] })
    write('src/api/AGENTS.md', 'api\n')
    expect((await audit())['nested-agents']!.ok).toBe(true)
  })

  it('compte une seule fois un fichier en conflit, présent à trois étapes de l’index', async () => {
    const conflict = () => {
      const blob = (text: string) => execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: repo, input: text }).toString().trim()
      const stages = ['base', 'ours', 'theirs'].map((text, index) => `100644 ${blob(text)} ${index + 1}\tconf/c.md`)
      execFileSync('git', ['update-index', '--index-info'], { cwd: repo, input: `${stages.join('\n')}\n` })
    }
    for (let index = 0; index < BIG_FOLDER_FILES - 2; index++) write(`conf/f${index}.ts`)
    commitAll()
    conflict()
    expect(git(repo, 'ls-files', '-u', '--', 'conf/c.md').split('\n')).toHaveLength(3)
    expect((await audit())['nested-agents']).toMatchObject({ ok: true, files: [] })
    write(`conf/f${BIG_FOLDER_FILES}.ts`)
    git(repo, 'add', `conf/f${BIG_FOLDER_FILES}.ts`)
    expect(git(repo, 'ls-files', '-u', '--', 'conf/c.md').split('\n')).toHaveLength(3)
    expect((await audit())['nested-agents']).toMatchObject({ ok: false, files: ['conf/AGENTS.md'] })
  })

  it('distingue un inventaire Git en échec d’un inventaire vide obtenu avec succès', async () => {
    expect((await audit())['nested-agents']).toMatchObject({ ok: true, files: [] })
    writeFileSync(join(repo, '.git/index'), 'pas un index')
    const items = await audit()
    expect(items['nested-agents']).toMatchObject({ ok: false, files: [] })
    expect(items['nested-agents']!.detail).toContain('n’a pas abouti')
    expect(Object.keys(items)).toHaveLength(7)
  })

  it('accepte un hook ou des permissions, et refuse un settings.json sans règle dure', async () => {
    write('.claude/settings.json', JSON.stringify({ permissions: { deny: ['Read(.env)'] } }))
    expect((await audit())['hard-rules']!.ok).toBe(true)
    write('.claude/settings.json', JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'npm test' }] }] } }))
    expect((await audit())['hard-rules']!.ok).toBe(true)
    write('.claude/settings.json', JSON.stringify({ model: 'opus' }))
    expect((await audit())['hard-rules']).toMatchObject({ ok: false, files: [] })
    write('.claude/settings.json', '{ pas du json')
    expect((await audit())['hard-rules']).toMatchObject({ ok: false, files: [] })
  })

  it('ne propose pas de hook sans commande de test détectée', async () => {
    git(repo, 'rm', '-q', 'package.json')
    commitAll()
    expect((await audit())['hard-rules']).toMatchObject({ ok: false, files: [] })
  })

  it('reconnaît la spec, les specs par tâche et les ADR', async () => {
    write('docs/SPEC.md')
    write('specs/001-feature/spec.md')
    write('docs/adr/0001-choix.md')
    const items = await audit()
    expect([items.spec!.ok, items['task-specs']!.ok, items.adr!.ok]).toEqual([true, true, true])
  })

  it('propose un fichier tiré des gabarits pour chaque point corrigeable', async () => {
    const items = await audit()
    expect(items.agents!.files).toEqual(['AGENTS.md'])
    expect(items.claude!.files).toEqual(['CLAUDE.md'])
    expect(items['hard-rules']!.files).toEqual(['.claude/settings.json'])
    expect(items.spec!.files).toEqual(['docs/SPEC.md'])
    expect(items['task-specs']!.files).toEqual(['specs/README.md'])
    expect(items.adr!.files).toEqual(['docs/adr/0001-record-architecture-decisions.md'])
  })
})

describe('faux positifs du bilan', () => {
  it.each([
    ['hooks vides', { hooks: {} }],
    ['hooks sans règle', { hooks: { PreToolUse: [] } }],
    ['groupe de hooks vide', { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [] }] } }],
    ['groupe de hooks mal formé', { hooks: { PreToolUse: [{}] } }],
    ['commande sans contenu', { hooks: { PreToolUse: [{ hooks: [{ type: 'command' }] }] } }],
    ['permissions vides', { permissions: { allow: [], deny: [] } }],
    ['permissions mal formées', { permissions: { allow: [42], deny: [' '] } }],
    ['clé de permissions inconnue', { permissions: { other: ['Bash'] } }],
  ])('refuse un settings.json avec %s', async (_name, settings) => {
    write('.claude/settings.json', JSON.stringify(settings))
    expect((await audit())['hard-rules']).toMatchObject({ ok: false, files: [] })
  })

  it('ne valide pas la spec et les ADR accessibles via un dossier docs symbolique', async () => {
    write('../autre/SPEC.md', '# Spec ailleurs')
    write('../autre/adr/0001-choix.md', '# Décision ailleurs')
    symlinkSync(join(dir, 'autre'), join(repo, 'docs'))
    const items = await audit()
    expect(items.spec).toMatchObject({ ok: false, files: [] })
    expect(items.adr).toMatchObject({ ok: false, files: [] })
  })

  it('refuse un fichier ordinaire nommé specs', async () => {
    write('specs', 'pas un dossier\n')
    expect((await audit())['task-specs']).toMatchObject({ ok: false, files: [] })
  })

  it('refuse un dossier docs/adr vide, et propose d’y écrire le premier ADR', async () => {
    mkdirSync(join(repo, 'docs/adr'), { recursive: true })
    expect((await audit()).adr).toMatchObject({ ok: false, files: ['docs/adr/0001-record-architecture-decisions.md'] })
    write('docs/adr/0001-choix.md')
    expect((await audit()).adr!.ok).toBe(true)
  })

  it('refuse un AGENTS.md ou un dossier docs/adr qui n’est qu’un lien ou un fichier', async () => {
    write('docs/adr', 'fichier\n')
    expect((await audit()).adr).toMatchObject({ ok: false })
  })

  it('ne propose pas de hook pour une commande de test présente seulement dans le checkout', async () => {
    git(repo, 'rm', '-q', 'package.json')
    commitAll()
    write('package.json', JSON.stringify({ scripts: { test: 'vitest run' } }))
    expect((await audit())['hard-rules']).toMatchObject({ ok: false, files: [] })
  })
})

describe('lectures du bilan', () => {
  const fifo = (path: string) => execFileSync('mkfifo', [join(repo, path)])

  it.each(['AGENTS.md', 'CLAUDE.md', '.claude/settings.json'])('ne lit pas %s quand c’est un tube nommé', async (path) => {
    mkdirSync(join(repo, '.claude'), { recursive: true })
    fifo(path)
    const items = await audit()
    expect(Object.values(items).filter((item) => !item.ok).length).toBeGreaterThan(0)
    expect([items.agents, items.claude, items['hard-rules']].filter((item) => item!.files.length === 0 && !item!.ok).length)
      .toBeGreaterThan(0)
  })

  it('ne lit pas un AGENTS.md lien symbolique, même vers un fichier ordinaire', async () => {
    write('../autre.md', '# ailleurs\n')
    symlinkSync(join(dir, 'autre.md'), join(repo, 'AGENTS.md'))
    expect((await audit()).agents).toMatchObject({ ok: false, files: [] })
  })

  it('refuse un AGENTS.md démesuré sans le charger', async () => {
    write('AGENTS.md', 'x'.repeat(3 * 1024 * 1024))
    expect((await audit()).agents).toMatchObject({ ok: false, files: [] })
  })

  it('corrige un point sans lire les fichiers des autres points', async () => {
    fifo('AGENTS.md')
    const result = await applyAuditFix(repo, workspaces, 'spec')
    expect(result.files).toEqual(['docs/SPEC.md'])
  })
})

describe('création hors du worktree', () => {
  it('ne crée aucun dossier hors du worktree quand docs est un lien vers un dossier existant', async () => {
    const outside = join(dir, 'dehors')
    mkdirSync(outside)
    symlinkSync(outside, join(repo, 'docs'))
    commitAll()
    await expect(applyAuditFix(repo, workspaces, 'adr')).rejects.toThrow()
    expect(existsSync(join(outside, 'adr'))).toBe(false)
    await expect(applyAuditFix(repo, workspaces, 'spec')).rejects.toThrow()
    expect(existsSync(join(outside, 'SPEC.md'))).toBe(false)
    expect(git(repo, 'branch', '--list', 'chore/*')).toBe('')
  })
})

describe('applyAuditFix', () => {
  it('garde la révision analysée si la branche de base avance avant la création du worktree', async () => {
    const analyzed = git(repo, 'rev-parse', 'HEAD')
    git(repo, 'switch', '-q', '-c', 'sans-tests')
    git(repo, 'rm', '-q', 'package.json')
    commitAll()
    const createWorktree = worktrees.createWorktree
    const spy = vi.spyOn(worktrees, 'createWorktree').mockImplementationOnce((...args) => {
      git(repo, 'branch', '-f', 'main', 'sans-tests')
      return createWorktree(...args)
    })
    try {
      const result = await applyAuditFix(repo, workspaces, 'hard-rules')
      expect(git(result.worktreePath, 'rev-parse', 'HEAD^')).toBe(analyzed)
      expect(result.files).toEqual(['.claude/settings.json'])
    } finally {
      spy.mockRestore()
    }
  })

  it('commite le fichier du point choisi sur une branche dédiée sans toucher au dépôt', async () => {
    const before = git(repo, 'rev-parse', 'HEAD')
    const result = await applyAuditFix(repo, workspaces, 'spec')
    expect(result.branch).toBe('chore/structure-spec')
    expect(result.files).toEqual(['docs/SPEC.md'])
    expect(readFileSync(join(result.worktreePath, 'docs/SPEC.md'), 'utf8')).toContain('# Spec :')
    expect(git(result.worktreePath, 'status', '--porcelain')).toBe('')
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(before)
    expect(existsSync(join(repo, 'docs'))).toBe(false)
  })

  it('crée un AGENTS.md par gros dossier manquant', async () => {
    bigFolder('src/api')
    commitAll()
    const result = await applyAuditFix(repo, workspaces, 'nested-agents')
    expect(result.files).toEqual(['src/api/AGENTS.md'])
    expect(readFileSync(join(result.worktreePath, 'src/api/AGENTS.md'), 'utf8')).toContain('src/api')
  })

  it('n’écrase jamais un fichier existant', async () => {
    write('docs/SPEC.md', '# la mienne\n')
    await expect(applyAuditFix(repo, workspaces, 'spec')).rejects.toThrow(/aucune correction/i)
    expect(readFileSync(join(repo, 'docs/SPEC.md'), 'utf8')).toBe('# la mienne\n')
  })

  it('refuse un point sans correction automatique', async () => {
    write('AGENTS.md', lines(AGENTS_MAX_LINES + 10))
    await expect(applyAuditFix(repo, workspaces, 'agents')).rejects.toThrow(/aucune correction/i)
    expect(git(repo, 'branch', '--list', 'chore/*')).toBe('')
  })
})

describe('branche de base', () => {
  // Le checkout est sur une branche locale qui a perdu les fichiers que la branche par défaut contient encore.
  const checkoutWithout = (...paths: string[]) => {
    git(repo, 'switch', '-q', '-c', 'locale')
    git(repo, 'rm', '-q', ...paths)
    commitAll()
  }

  it('n’annonce pas un fichier absent du checkout mais déjà présent sur la base, et refuse de le corriger', async () => {
    write('AGENTS.md', lines(3))
    commitAll()
    checkoutWithout('AGENTS.md')
    const { agents } = await audit()
    expect(agents).toMatchObject({ ok: false, files: [] })
    expect(agents!.detail).toContain('branche de base')
    await expect(applyAuditFix(repo, workspaces, 'agents')).rejects.toThrow(/aucune correction/i)
    expect(git(repo, 'branch', '--list', 'chore/*')).toBe('')
  })

  it('ne montre que les AGENTS.md ajoutables sur la base quand plusieurs dossiers manquent', async () => {
    bigFolder('src/api')
    bigFolder('web')
    write('web/AGENTS.md', 'web\n')
    commitAll()
    checkoutWithout('web/AGENTS.md')
    expect((await audit())['nested-agents']).toMatchObject({ ok: false, files: ['src/api/AGENTS.md'] })
    expect((await applyAuditFix(repo, workspaces, 'nested-agents')).files).toEqual(['src/api/AGENTS.md'])
  })

  it('refuse une correction dont la liste recalculée diffère de celle du bilan, sans rien écrire', async () => {
    bigFolder('src/api')
    bigFolder('web')
    commitAll()
    git(repo, 'switch', '-q', '-c', 'locale')
    const shown = (await audit())['nested-agents']!.files
    expect(shown).toEqual(['src/api/AGENTS.md', 'web/AGENTS.md'])
    git(repo, 'switch', '-q', 'main')
    write('web/AGENTS.md', 'web\n')
    commitAll()
    git(repo, 'switch', '-q', 'locale')
    await expect(applyAuditFix(repo, workspaces, 'nested-agents', shown)).rejects.toThrow(/bilan.*périmé|a changé/i)
    expect(git(repo, 'branch', '--list', 'chore/*')).toBe('')
  })

  it('demande de relancer le bilan quand la base reçoit le seul fichier affiché', async () => {
    git(repo, 'switch', '-q', '-c', 'locale')
    const shown = (await audit()).spec!.files
    expect(shown).toEqual(['docs/SPEC.md'])
    git(repo, 'switch', '-q', 'main')
    write('docs/SPEC.md', '# la base\n')
    commitAll()
    git(repo, 'switch', '-q', 'locale')
    await expect(applyAuditFix(repo, workspaces, 'spec', shown)).rejects.toThrow(/bilan.*périmé/i)
  })

  it('ne propose pas de correction qui dépasse le nombre de fichiers que le canal accepte', async () => {
    for (const name of ['a', 'b', 'c']) bigFolder(`src/${name}`)
    commitAll()
    const { 'nested-agents': nested } = await audit()
    expect(nested).toMatchObject({ ok: false, files: [] })
    expect(nested!.detail).toMatch(/plus de 2 dossiers|à la main/i)
    await expect(applyAuditFix(repo, workspaces, 'nested-agents')).rejects.toThrow(/aucune correction/i)
  })

  it('applique le plafond de fichiers après avoir écarté ceux qui existent déjà sur la base', async () => {
    for (const name of ['a', 'b', 'c']) bigFolder(`src/${name}`)
    write('src/a/AGENTS.md', 'a\n')
    write('src/b/AGENTS.md', 'b\n')
    commitAll()
    checkoutWithout('src/a/AGENTS.md', 'src/b/AGENTS.md')
    expect((await audit())['nested-agents']).toMatchObject({ ok: false, files: ['src/c/AGENTS.md'] })
    expect((await applyAuditFix(repo, workspaces, 'nested-agents')).files).toEqual(['src/c/AGENTS.md'])
  })

  describe('lectures de la base', () => {
    const readsBase = (args: string[]) => args.includes('ls-tree') && args.includes(git(repo, 'rev-parse', 'main'))

    it('ne propose aucune correction lorsque la résolution de la révision de base échoue', async () => {
      const runGit = gitEnv.runGit
      const spy = vi.spyOn(gitEnv, 'runGit').mockImplementation(async (cwd, args, ...rest) => {
        if (args.includes('rev-parse') && args.includes('refs/heads/main^{commit}')) throw new Error('spawn EMFILE')
        return runGit(cwd, args, ...rest)
      })
      try {
        const items = await auditProject(repo)
        expect(items.every(({ files }) => files.length === 0)).toBe(true)
        expect(items.find(({ id }) => id === 'agents')?.detail).toContain('n’a pas abouti')
        await expect(applyAuditFix(repo, workspaces, 'agents')).rejects.toThrow(/n’a pas abouti/)
        expect(git(repo, 'branch', '--list', 'chore/*')).toBe('')
      } finally {
        spy.mockRestore()
      }
    })

    it('lit la base une commande Git à la fois, pour ne pas épuiser les descripteurs de fichiers', async () => {
      for (const name of ['a', 'b', 'c', 'd', 'e', 'f']) bigFolder(`src/${name}`)
      commitAll()
      git(repo, 'switch', '-q', '-c', 'locale')
      const runGit = gitEnv.runGit
      let running = 0
      let peak = 0
      const spy = vi.spyOn(gitEnv, 'runGit').mockImplementation(async (cwd, args, ...rest) => {
        if (!readsBase(args)) return runGit(cwd, args, ...rest)
        peak = Math.max(peak, ++running)
        try {
          return await runGit(cwd, args, ...rest)
        } finally {
          running--
        }
      })
      try {
        await audit()
      } finally {
        spy.mockRestore()
      }
      expect(peak).toBe(1)
    })

    it('ne lance pas un processus Git par candidat : le nombre de lectures de la base ne dépend pas du nombre de dossiers', async () => {
      const names = Array.from({ length: 30 }, (_, index) => `n${index}`)
      for (const name of names) bigFolder(`src/${name}`)
      commitAll()
      git(repo, 'switch', '-q', '-c', 'locale')
      const runGit = gitEnv.runGit
      const calls: string[][] = []
      const spy = vi.spyOn(gitEnv, 'runGit').mockImplementation(async (cwd, args, ...rest) => {
        if (readsBase(args) && args.some((arg) => arg.startsWith('src/n'))) calls.push(args)
        return runGit(cwd, args, ...rest)
      })
      try {
        expect((await audit())['nested-agents']).toMatchObject({ ok: false, files: [] })
      } finally {
        spy.mockRestore()
      }
      // Un groupe par profondeur (src/n*, puis src/n*/AGENTS.md), au lieu d'un processus par candidat.
      expect(calls.length).toBeLessThanOrEqual(2)
      expect(calls.every((args) => args.length - args.indexOf('--') - 1 <= LS_TREE_BATCH_PATHS)).toBe(true)
    })

    it('lit par groupes bornés les modes de la base, et ignore les chemins absents', async () => {
      write('src/AGENTS.md', 'a\n')
      write('docs', 'un fichier\n')
      commitAll()
      const absent = Array.from({ length: LS_TREE_BATCH_PATHS * 2 + 1 }, (_, index) => `absent/${index}`)
      const modes = await entryModes(repo, git(repo, 'rev-parse', 'HEAD'), ['src', 'src/AGENTS.md', ...absent, 'docs', 'src/AGENTS.md/x'])
      expect(Object.fromEntries(modes)).toEqual({ src: '040000', 'src/AGENTS.md': '100644', docs: '100644' })
    })

    it('signale la base illisible même sur un dépôt déjà structuré, sans correction ni « OK »', async () => {
      for (const file of templateFiles('app', 'npm test')) write(file.path, file.content)
      write('specs/README.md')
      write('docs/adr/0001-choix.md')
      commitAll()
      expect(Object.values(await audit()).every(({ ok }) => ok)).toBe(true)
      const runGit = gitEnv.runGit
      const spy = vi.spyOn(gitEnv, 'runGit').mockImplementation(async (cwd, args, ...rest) => {
        if (args.includes('rev-parse') && args.includes('refs/heads/main^{commit}')) throw new Error('spawn EMFILE')
        return runGit(cwd, args, ...rest)
      })
      try {
        const items = await auditProject(repo)
        expect(items).toHaveLength(7)
        for (const item of items) expect(item).toMatchObject({ ok: false, files: [] })
        for (const item of items) expect(item.detail).toContain('n’a pas abouti')
      } finally {
        spy.mockRestore()
      }
    })

    it('dit que la détection de la commande de test était indisponible quand les réglages manquent', async () => {
      const runGit = gitEnv.runGit
      const spy = vi.spyOn(gitEnv, 'runGit').mockImplementation(async (cwd, args, ...rest) => {
        if (args.includes('rev-parse') && args.includes('refs/heads/main^{commit}')) throw new Error('spawn EMFILE')
        return runGit(cwd, args, ...rest)
      })
      try {
        const { 'hard-rules': hardRules } = await audit()
        expect(hardRules!.detail).toContain('indisponible')
        expect(hardRules!.detail).not.toContain('Aucune commande de test détectée')
      } finally {
        spy.mockRestore()
      }
    })

    it('lit littéralement un chemin qui commence par « : », sans le prendre pour un pathspec', async () => {
      write('exemples/AGENTS.md', 'a\n')
      write(':exemples/AGENTS.md', 'b\n')
      commitAll()
      const modes = await entryModes(repo, git(repo, 'rev-parse', 'HEAD'), ['exemples/AGENTS.md', ':exemples/AGENTS.md'])
      expect(Object.fromEntries(modes)).toEqual({ 'exemples/AGENTS.md': '100644', ':exemples/AGENTS.md': '100644' })
    })

    it('traite une lecture Git en échec comme une vérification non aboutie, jamais comme un fichier absent', async () => {
      write('AGENTS.md', lines(3))
      commitAll()
      checkoutWithout('AGENTS.md')
      const runGit = gitEnv.runGit
      const spy = vi.spyOn(gitEnv, 'runGit').mockImplementation(async (cwd, args, ...rest) => {
        if (readsBase(args) && args.includes('AGENTS.md')) throw new Error('spawn EMFILE')
        return runGit(cwd, args, ...rest)
      })
      try {
        const { agents } = await audit()
        expect(agents).toMatchObject({ ok: false, files: [] })
        expect(agents!.detail).toContain('n’a pas abouti')
        await expect(applyAuditFix(repo, workspaces, 'agents')).rejects.toThrow(/n’a pas abouti/)
        expect(git(repo, 'branch', '--list', 'chore/*')).toBe('')
      } finally {
        spy.mockRestore()
      }
    })
  })

  it('n’annonce pas un fichier dont un parent est un fichier ordinaire sur la base', async () => {
    write('docs', 'un fichier\n')
    commitAll()
    checkoutWithout('docs')
    const { spec } = await audit()
    expect(spec).toMatchObject({ ok: false, files: [] })
    expect(spec!.detail).toContain('docs')
    await expect(applyAuditFix(repo, workspaces, 'spec')).rejects.toThrow(/aucune correction/i)
    expect(git(repo, 'branch', '--list', 'chore/*')).toBe('')
  })

  it('revalide au clic : un fichier ajouté sur la base depuis le bilan n’est pas recréé', async () => {
    git(repo, 'switch', '-q', '-c', 'locale')
    expect((await audit()).spec!.files).toEqual(['docs/SPEC.md'])
    git(repo, 'switch', '-q', 'main')
    write('docs/SPEC.md', '# la base\n')
    commitAll()
    git(repo, 'switch', '-q', 'locale')
    await expect(applyAuditFix(repo, workspaces, 'spec')).rejects.toThrow(/aucune correction.*branche de base/i)
    expect(git(repo, 'branch', '--list', 'chore/*')).toBe('')
  })
})

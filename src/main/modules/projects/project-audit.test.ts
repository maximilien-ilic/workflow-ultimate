import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyAuditFix, auditProject, BIG_FOLDER_FILES } from './project-audit'
import { AGENTS_MAX_LINES } from './project-template'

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

  it('accepte un hook ou des permissions, et refuse un settings.json sans règle dure', async () => {
    write('.claude/settings.json', JSON.stringify({ permissions: { deny: ['Read(.env)'] } }))
    expect((await audit())['hard-rules']!.ok).toBe(true)
    write('.claude/settings.json', JSON.stringify({ hooks: { PreToolUse: [] } }))
    expect((await audit())['hard-rules']!.ok).toBe(true)
    write('.claude/settings.json', JSON.stringify({ model: 'opus' }))
    expect((await audit())['hard-rules']).toMatchObject({ ok: false, files: [] })
    write('.claude/settings.json', '{ pas du json')
    expect((await audit())['hard-rules']).toMatchObject({ ok: false, files: [] })
  })

  it('ne propose pas de hook sans commande de test détectée', async () => {
    rmSync(join(repo, 'package.json'))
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

describe('applyAuditFix', () => {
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

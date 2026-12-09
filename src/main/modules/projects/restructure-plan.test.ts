import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_LIST_BYTES, planRestructure, restructureChoice, restructurePrompt } from './restructure-plan'

// Limite d'un argument de commande sous Linux (MAX_ARG_STRLEN).
const MAX_ARG_BYTES = 128 * 1024
let repo: string
const git = (...args: string[]) => execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: repo }).toString().trim()
const bins = { 'claude-code': 'claude-simule', codex: 'codex-simule' }
const MAP = [{ oldPath: 'notes/plan.md', newPath: 'docs/plan.md', role: 'product', referrers: ['README.md'] }]

beforeEach(() => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), 'wu-plan-')))
  git('init', '-qb', 'main')
  git('config', 'user.name', 't')
  git('config', 'user.email', 't@t')
  mkdirSync(join(repo, 'notes'))
  writeFileSync(join(repo, 'README.md'), 'notes/plan.md\n')
  writeFileSync(join(repo, 'notes/plan.md'), '# Plan\n')
  git('add', '-A')
  git('commit', '-qm', 'base')
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))

describe('restructureChoice', () => {
  it.each([[10, 'sonnet', 'low'], [500, 'sonnet', 'high'], [5000, 'opus', 'high']])(
    'choisit le modèle de Claude Code selon %i fichiers', (files, model, effort) => {
      expect(restructureChoice('claude-code', files)).toMatchObject({ model, effort })
    })

  it('laisse Codex choisir son modèle quand le catalogue est inconnu', () => {
    expect(restructureChoice('codex', 10)).toEqual({ effort: 'medium' })
  })
})

describe('restructurePrompt', () => {
  it('reprend la méthode ICM, la liste des fichiers et interdit toute écriture et tout script du skill', () => {
    const prompt = restructurePrompt(['README.md', 'notes/plan.md'])
    for (const word of ['catalog', 'contract', 'factory', 'product', 'dead', 'référents', '_archive/', 'JSON'])
      expect(prompt).toContain(word)
    expect(prompt).toContain('- notes/plan.md')
    expect(prompt).toMatch(/ne modifie aucun fichier/i)
    expect(prompt).toMatch(/jamais de script du skill/i)
  })

  it('borne en octets UTF-8 le prompt, signale le nombre de chemins omis et garde les instructions', () => {
    const files = Array.from({ length: 2000 }, (_, index) => `${'é'.repeat(65)}${index}.md`)
    const prompt = restructurePrompt(files)
    const listed = prompt.split('\n').filter((line) => line.startsWith('- ')).length
    expect(Buffer.byteLength(prompt)).toBeLessThan(MAX_ARG_BYTES)
    expect(listed).toBeLessThan(files.length)
    expect(prompt).toContain(`(liste tronquée : ${files.length - listed} fichiers de plus)`)
    for (const word of ['catalog', '_archive/', 'JSON', 'Ne modifie aucun fichier']) expect(prompt).toContain(word)
  })

  it('transmet tout un inventaire qui tient dans le budget', () => {
    const files = Array.from({ length: 3000 }, (_, index) => `f${index}.md`)
    expect(restructurePrompt(files)).not.toContain('liste tronquée')
    expect(MAX_LIST_BYTES).toBeLessThan(MAX_ARG_BYTES)
  })
})

describe('planRestructure', () => {
  it('lance l’agent en lecture seule dans le dépôt et renvoie la carte validée', async () => {
    const run = vi.fn(async () => `Voici :\n${JSON.stringify(MAP)}`)
    await expect(planRestructure(repo, 'claude-code', bins, run)).resolves.toEqual({ baseRevision: git('rev-parse', 'HEAD'), rows: MAP })
    const [agent, bin, args, cwd, input] = run.mock.calls[0]! as unknown as [string, string, string[], string, string]
    expect([agent, bin]).toEqual(['claude-code', 'claude-simule'])
    expect(cwd).not.toBe(repo)
    expect(args.slice(0, 3)).toEqual(['--print', '--permission-mode', 'plan'])
    expect(args).toEqual(expect.arrayContaining(['--restricted', '--tools', 'Read,Grep,Glob', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}']))
    expect(JSON.stringify(args)).not.toContain('notes/plan.md')
    expect(input).toContain('notes/plan.md')
  })

  it('lance Codex dans le bac à sable en lecture seule, sans approbation ni session', async () => {
    const run = vi.fn(async () => JSON.stringify(MAP))
    await planRestructure(repo, 'codex', bins, run)
    const args = (run.mock.calls[0] as unknown as [string, string, string[]])[2]
    expect(args.slice(0, 3)).toEqual(['exec', '--sandbox', 'read-only'])
    expect(args).toEqual(expect.arrayContaining(['approval_policy="never"', '--ephemeral']))
    expect(args.slice(-2)).toEqual(['--', '-'])
    expect(JSON.stringify(args)).not.toContain('notes/plan.md')
  })

  it('fait lire à l’agent la révision de base, pas le checkout courant, puis retire la copie', async () => {
    writeFileSync(join(repo, 'notes/plan.md'), '# Modifié dans le checkout\n')
    writeFileSync(join(repo, 'notes/nouveau.md'), 'absent de la base\n')
    const seen: { plan: string; nouveau: boolean; cwd: string }[] = []
    const run = vi.fn(async (_agent: string, _bin: string, _args: string[], cwd: string) => {
      seen.push({ plan: readFileSync(join(cwd, 'notes/plan.md'), 'utf8'), nouveau: existsSync(join(cwd, 'notes/nouveau.md')), cwd })
      return JSON.stringify(MAP)
    })
    await planRestructure(repo, 'claude-code', bins, run)
    expect(seen).toEqual([{ plan: '# Plan\n', nouveau: false, cwd: seen[0]!.cwd }])
    expect(existsSync(seen[0]!.cwd)).toBe(false)
    expect(git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1)
    expect(readFileSync(join(repo, 'notes/plan.md'), 'utf8')).toBe('# Modifié dans le checkout\n')
    expect(git('branch', '--show-current')).toBe('main')
  })

  it('retire la copie même quand l’agent échoue', async () => {
    let copy = ''
    const run = async (_agent: string, _bin: string, _args: string[], cwd: string): Promise<string> => {
      copy = cwd
      throw new Error('échec simulé')
    }
    await expect(planRestructure(repo, 'claude-code', bins, run)).rejects.toThrow('échec simulé')
    expect(existsSync(copy)).toBe(false)
    expect(git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1)
  })

  it('n’exécute aucun hook Git du dépôt pour préparer la copie', async () => {
    const hook = join(repo, '.git/hooks/post-checkout')
    writeFileSync(hook, `#!/bin/sh\ntouch "${repo}/marqueur-hook"\n`, { mode: 0o755 })
    await planRestructure(repo, 'claude-code', bins, async () => JSON.stringify(MAP))
    expect(existsSync(join(repo, 'marqueur-hook'))).toBe(false)
  })

  it('ne nettoie pas l’inscription d’un autre worktree dont le dossier est absent', async () => {
    const other = join(tmpdir(), `wu-plan-autre-${process.pid}`)
    git('worktree', 'add', '-q', '--detach', other)
    rmSync(other, { recursive: true, force: true })
    try {
      await planRestructure(repo, 'claude-code', bins, async () => JSON.stringify(MAP))
      expect(git('worktree', 'list', '--porcelain')).toContain(`worktree ${other}`)
    } finally {
      git('worktree', 'prune')
    }
  })

  it('ne laisse aucune trace dans le dépôt', async () => {
    await planRestructure(repo, 'claude-code', bins, async () => JSON.stringify(MAP))
    expect(git('status', '--porcelain')).toBe('')
    expect(git('branch', '--list')).toBe('* main')
  })

  it('refuse une carte dont un chemin n’existe pas dans le dépôt', async () => {
    const bad = [{ ...MAP[0], oldPath: 'notes/inventé.md' }]
    await expect(planRestructure(repo, 'claude-code', bins, async () => JSON.stringify(bad))).rejects.toThrow(/inventé\.md/)
  })

  it('refuse une sortie qui n’est pas une carte', async () => {
    await expect(planRestructure(repo, 'codex', bins, async () => 'Rien à faire.')).rejects.toThrow(/^Carte de migration invalide/)
  })
})

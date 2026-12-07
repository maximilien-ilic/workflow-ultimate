import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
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
    const [agent, bin, args, cwd] = run.mock.calls[0]! as unknown as [string, string, string[], string]
    expect([agent, bin, cwd]).toEqual(['claude-code', 'claude-simule', repo])
    expect(args.slice(0, 3)).toEqual(['--print', '--permission-mode', 'plan'])
    expect(args).toEqual(expect.arrayContaining(['--restricted', '--tools', 'Read,Grep,Glob', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}']))
    expect(args.at(-1)).toContain('notes/plan.md')
  })

  it('lance Codex dans le bac à sable en lecture seule, sans approbation ni session', async () => {
    const run = vi.fn(async () => JSON.stringify(MAP))
    await planRestructure(repo, 'codex', bins, run)
    const args = (run.mock.calls[0] as unknown as [string, string, string[]])[2]
    expect(args.slice(0, 3)).toEqual(['exec', '--sandbox', 'read-only'])
    expect(args).toEqual(expect.arrayContaining(['approval_policy="never"', '--ephemeral']))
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

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isRestoring, whileRestoring } from './worktree-busy'
import { previewCleanup, runCleanup } from './worktree-cleanup'
import { createWorktree } from './worktrees'

const DAY_MS = 86_400_000
const OLD_DATE = '2020-01-01T00:00:00'
const idle = { hasActiveTurn: () => false, hasOpenTerminal: () => false }
let dir: string
let repo: string
let workspaces: string
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString()

function commit(cwd: string, message: string, date?: string) {
  const env = date ? { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } : process.env
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', message], { cwd, env })
}

// Une branche avec un commit à la date donnée, dans son worktree.
async function worktree(branch: string, date?: string) {
  const path = await createWorktree(repo, workspaces, { branch })
  commit(path, branch, date)
  return path
}

async function linkedDefaultBranch(branch: string) {
  git(repo, 'branch', '-m', branch)
  git(repo, 'update-ref', `refs/remotes/origin/${branch}`, 'HEAD')
  git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${branch}`)
  git(repo, 'switch', '-q', '-c', 'checkout')
  const path = join(workspaces, 'base')
  mkdirSync(workspaces, { recursive: true })
  git(repo, 'worktree', 'add', '-q', path, branch)
  return path
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-cleanup-')))
  repo = join(dir, 'app')
  workspaces = join(dir, 'workspaces')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  commit(repo, 'init')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('previewCleanup', () => {
  it('propose les branches fusionnées, pas celles qui ont de l’avance ni le worktree principal', async () => {
    const merged = await worktree('feat/fusionnee')
    await worktree('feat/en-cours')
    git(repo, 'merge', '-q', '--ff-only', 'feat/fusionnee')
    const preview = await previewCleanup(repo, { merged: true, inactiveDays: null })
    expect(preview).toEqual([{ path: merged, branch: 'feat/fusionnee', reasons: ['merged'], dirtyFiles: 0 }])
  })

  it('ignore un worktree neuf, sans commit propre, même s’il est « fusionné »', async () => {
    await createWorktree(repo, workspaces, { branch: 'feat/neuf' })
    expect(await previewCleanup(repo, { merged: true, inactiveDays: null })).toEqual([])
  })

  it('ignore une branche neuve avancée en fast-forward sur main', async () => {
    const path = await createWorktree(repo, workspaces, { branch: 'feat/fast-forward' })
    commit(repo, 'main avance')
    git(path, 'merge', '-q', '--ff-only', 'main')
    expect(await previewCleanup(repo, { merged: true, inactiveDays: null })).toEqual([])
  })

  it('propose une branche dont le seul commit propre est un commit de fusion', async () => {
    const path = await createWorktree(repo, workspaces, { branch: 'feat/merge' })
    git(repo, 'branch', 'side')
    git(repo, 'switch', '-q', 'side')
    commit(repo, 'side')
    git(repo, 'switch', '-q', 'main')
    git(path, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '-m', 'merge side', 'side')
    git(repo, 'merge', '-q', '--ff-only', 'feat/merge')
    const candidates = await previewCleanup(repo, { merged: true, inactiveDays: null })
    expect(candidates.map((candidate) => candidate.reasons)).toEqual([['merged']])
  })

  it('reconnaît un commit de fusion dont le message de reflog est traduit', async () => {
    const path = await createWorktree(repo, workspaces, { branch: 'feat/merge-fr' })
    git(repo, 'branch', 'side-fr')
    git(repo, 'switch', '-q', 'side-fr')
    commit(repo, 'side')
    git(repo, 'switch', '-q', 'main')
    const merge = git(path, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit-tree', '-p', 'HEAD', '-p', 'side-fr', '-m', 'merge', 'HEAD^{tree}').trim()
    git(path, 'update-ref', '-m', "merge side-fr: Fusion réalisée par la stratégie 'ort'.", 'refs/heads/feat/merge-fr', merge)
    git(repo, 'merge', '-q', '--ff-only', 'feat/merge-fr')
    const candidates = await previewCleanup(repo, { merged: true, inactiveDays: null })
    expect(candidates.map((candidate) => candidate.reasons)).toEqual([['merged']])
  })

  it('propose une branche fusionnée après son renommage', async () => {
    const path = await worktree('feat/fusionnee-renommee')
    git(repo, 'merge', '-q', '--ff-only', 'feat/fusionnee-renommee')
    git(repo, 'branch', '-m', 'feat/fusionnee-renommee', 'feat/renommee')
    expect(await previewCleanup(repo, { merged: true, inactiveDays: null })).toEqual([
      { path, branch: 'feat/renommee', reasons: ['merged'], dirtyFiles: 0 },
    ])
  })

  it('propose une branche dont le commit propre a été amendé puis fusionné', async () => {
    const path = await worktree('feat/amendee')
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--amend', '-q', '--allow-empty', '-m', 'amend'], { cwd: path })
    git(repo, 'merge', '-q', '--ff-only', 'feat/amendee')
    expect(await previewCleanup(repo, { merged: true, inactiveDays: null })).toMatchObject([
      { path, branch: 'feat/amendee', reasons: ['merged'] },
    ])
  })

  it('ignore une branche neuve renommée sans commit propre', async () => {
    await createWorktree(repo, workspaces, { branch: 'feat/neuf' })
    git(repo, 'branch', '-m', 'feat/neuf', 'feat/neuf-renommee')
    expect(await previewCleanup(repo, { merged: true, inactiveDays: null })).toEqual([])
  })

  it('propose les worktrees inactifs depuis N jours d’après leur dernier commit', async () => {
    const old = await worktree('feat/ancienne', OLD_DATE)
    await worktree('feat/recente')
    const preview = await previewCleanup(repo, { merged: false, inactiveDays: 30 })
    expect(preview.map((c) => [c.path, c.reasons])).toEqual([[old, ['inactive']]])
  })

  it('cumule les raisons et signale les changements non commités', async () => {
    const path = await worktree('feat/les-deux', OLD_DATE)
    git(repo, 'merge', '-q', '--ff-only', 'feat/les-deux')
    writeFileSync(join(path, 'brouillon.txt'), 'x')
    const [candidate] = await previewCleanup(repo, { merged: true, inactiveDays: 30 }, Date.now() + DAY_MS)
    expect(candidate).toMatchObject({ reasons: ['merged', 'inactive'], dirtyFiles: 1 })
  })

  it('sans aucune règle, ne propose rien', async () => {
    await worktree('feat/ancienne', OLD_DATE)
    expect(await previewCleanup(repo, { merged: false, inactiveDays: null })).toEqual([])
  })

  it.each(['main', 'trunk'])('exclut le worktree lié de la branche de base %s même s’il est inactif', async (branch) => {
    const path = await linkedDefaultBranch(branch)
    expect(await previewCleanup(repo, { merged: false, inactiveDays: 30 }, Date.now() + 40 * DAY_MS)).toEqual([])
    const report = await runCleanup(repo, { merged: false, inactiveDays: 30 }, [path], idle)
    expect(report.removed).toEqual([])
    expect(report.skipped.map(({ path: skipped }) => skipped)).toEqual([path])
    expect(existsSync(path)).toBe(true)
  })

  it('utilise la référence distante pour détecter les branches fusionnées', async () => {
    await linkedDefaultBranch('main')
    const merged = await worktree('feat/fusionnee')
    git(repo, 'update-ref', 'refs/remotes/origin/main', git(merged, 'rev-parse', 'HEAD').trim())
    expect(await previewCleanup(repo, { merged: true, inactiveDays: null })).toMatchObject([
      { path: merged, branch: 'feat/fusionnee', reasons: ['merged'] },
    ])
  })
})

describe('runCleanup', () => {
  const rules = { merged: false, inactiveDays: 30 }

  it('supprime la sélection confirmée et rapporte le reste', async () => {
    const first = await worktree('feat/a', OLD_DATE)
    const second = await worktree('feat/b', OLD_DATE)
    const report = await runCleanup(repo, rules, [first], idle)
    expect(report).toEqual({ removed: [first], skipped: [] })
    expect(existsSync(first)).toBe(false)
    expect(existsSync(second)).toBe(true)
  })

  it('ne supprime jamais un worktree avec des changements non commités', async () => {
    const path = await worktree('feat/sale', OLD_DATE)
    writeFileSync(join(path, 'brouillon.txt'), 'x')
    const report = await runCleanup(repo, rules, [path], idle)
    expect(report.removed).toEqual([])
    expect(report.skipped).toEqual([{ path, reason: expect.stringContaining('non commité') }])
    expect(existsSync(join(path, 'brouillon.txt'))).toBe(true)
  })

  it('ignore un chemin qui n’est pas candidat (principal, récent, inconnu)', async () => {
    const recent = await worktree('feat/recente')
    const report = await runCleanup(repo, rules, [recent, repo, join(dir, 'ailleurs')], idle)
    expect(report.removed).toEqual([])
    expect(report.skipped.map((s) => s.path)).toEqual([recent, repo, join(dir, 'ailleurs')])
    expect(existsSync(recent)).toBe(true)
    expect(existsSync(repo)).toBe(true)
  })

  it('saute un worktree où un agent ou un terminal travaille', async () => {
    const path = await worktree('feat/occupee', OLD_DATE)
    const report = await runCleanup(repo, rules, [path], { ...idle, hasActiveTurn: () => true })
    expect(report.removed).toEqual([])
    expect(report.skipped[0]?.reason).toMatch(/agent/)
    expect(existsSync(path)).toBe(true)
  })

  it('garde la branche : seul le worktree est retiré', async () => {
    const path = await worktree('feat/garde', OLD_DATE)
    await runCleanup(repo, rules, [path], idle)
    expect(git(repo, 'branch', '--list', 'feat/garde')).toContain('feat/garde')
  })

  // Un agent ou un terminal qui démarre après le premier contrôle : les contrôles suivants le voient.
  const startsAfterFirstCheck = (key: 'hasActiveTurn' | 'hasOpenTerminal') => {
    let calls = 0
    return { ...idle, [key]: () => ++calls > 1 }
  }

  it.each(['hasActiveTurn', 'hasOpenTerminal'] as const)('revérifie %s avant de supprimer', async (key) => {
    const path = await worktree('feat/demarre', OLD_DATE)
    const report = await runCleanup(repo, rules, [path], startsAfterFirstCheck(key))
    expect(report.removed).toEqual([])
    expect(report.skipped[0]?.reason).toMatch(/agent|terminal/)
    expect(existsSync(path)).toBe(true)
  })

  it('réserve le worktree pendant la vérification et la suppression, puis le libère', async () => {
    const path = await worktree('feat/reservee', OLD_DATE)
    const reserved: boolean[] = []
    const watching = { ...idle, hasActiveTurn: () => (reserved.push(isRestoring(path)), false) }
    await runCleanup(repo, rules, [path], watching)
    expect(reserved).toEqual([true, true])
    expect(isRestoring(path)).toBe(false)
  })

  it('refuse un worktree en cours de restauration, sans lui retirer sa réservation', async () => {
    const path = await worktree('feat/restauree', OLD_DATE)
    await whileRestoring(path, async () => {
      const report = await runCleanup(repo, rules, [path], idle)
      expect(report.removed).toEqual([])
      expect(report.skipped[0]?.reason).toMatch(/restauré/)
      expect(isRestoring(path)).toBe(true)
    })
    expect(existsSync(path)).toBe(true)
  })

  it('refuse une restauration démarrée pendant le nettoyage, sans lever sa réservation', async () => {
    const path = await worktree('feat/concurrente', OLD_DATE)
    const attempts: Promise<unknown>[] = []
    const watching = {
      ...idle,
      hasActiveTurn: () => {
        attempts.push(whileRestoring(path, async () => 'restauré').then(() => 'accepté', (error: Error) => error.message))
        return false
      },
    }
    const report = await runCleanup(repo, rules, [path], watching)
    expect(await Promise.all(attempts)).toEqual([expect.stringContaining('occupé'), expect.stringContaining('occupé')])
    expect(report.removed).toEqual([path])
  })
})

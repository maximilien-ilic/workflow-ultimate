import type { CleanupCandidate, CleanupReason, CleanupReport } from '../../../shared/ipc'
import { runGit } from './git-env'
import { assertWorktreeIdle, type WorktreeActivity } from './worktree-busy'
import { defaultBranchRef, dirtyFileCount, listWorktreeRecords, removeWorktree } from './worktrees'

const DAY_MS = 86_400_000
const SECOND_MS = 1000
const NOT_CANDIDATE = 'Ne correspond à aucune règle de nettoyage'
const DIRTY = 'Changements non commités : jamais supprimé'

export type CleanupRules = { merged: boolean; inactiveDays: number | null }

async function isAncestor(repo: string, head: string, base: string): Promise<boolean> {
  return runGit(repo, ['merge-base', '--is-ancestor', head, base]).then(
    () => true,
    () => false,
  )
}

// Une branche créée puis jamais commitée est aussi « fusionnée » : seul son journal (création, puis
// au moins un commit) la distingue d'une branche réellement livrée.
// shortcut: sans journal de références (core.logAllRefUpdates=false), rien n'est jugé fusionné ; à revoir si ce réglage se répand.
async function hasOwnCommits(repo: string, branch: string): Promise<boolean> {
  const log = await runGit(repo, ['reflog', 'show', '--format=%H', `refs/heads/${branch}`]).catch(() => '')
  return log.split('\n').filter(Boolean).length > 1
}

async function lastCommitMs(repo: string, head: string): Promise<number> {
  return Number(await runGit(repo, ['log', '-1', '--format=%ct', head])) * SECOND_MS
}

type Worktree = Awaited<ReturnType<typeof listWorktreeRecords>>[number]

async function reasonsFor(repo: string, base: string, worktree: Worktree, rules: CleanupRules, now: number) {
  const reasons: CleanupReason[] = []
  const { head, branch } = worktree
  if (!head || !branch) return reasons
  if (rules.merged && (await isAncestor(repo, head, base)) && (await hasOwnCommits(repo, branch))) reasons.push('merged')
  // shortcut: l'activité est la date du dernier commit ; des fichiers modifiés sans commit ne la prolongent pas, mais protègent (dirtyFiles), à affiner si l'usage le demande.
  if (rules.inactiveDays !== null && now - (await lastCommitMs(repo, head)) > rules.inactiveDays * DAY_MS) reasons.push('inactive')
  return reasons
}

// Lecture seule. Ni le worktree principal, ni la branche de base, ni un worktree détaché ne sont proposés.
export async function previewCleanup(repo: string, rules: CleanupRules, now = Date.now()): Promise<CleanupCandidate[]> {
  if (!rules.merged && rules.inactiveDays === null) return []
  const base = await defaultBranchRef(repo)
  const candidates: CleanupCandidate[] = []
  for (const worktree of await listWorktreeRecords(repo)) {
    if (worktree.main || !worktree.branch || `refs/heads/${worktree.branch}` === base) continue
    const reasons = await reasonsFor(repo, base, worktree, rules, now)
    if (reasons.length === 0) continue
    candidates.push({ path: worktree.path, branch: worktree.branch, reasons, dirtyFiles: await dirtyFileCount(worktree.path) })
  }
  return candidates
}

async function removeOne(repo: string, candidate: CleanupCandidate, activity: WorktreeActivity): Promise<string | null> {
  if (candidate.dirtyFiles > 0) return DIRTY
  try {
    assertWorktreeIdle(candidate.path, activity)
    await removeWorktree(repo, candidate.path, { force: false })
    return null
  } catch (error) {
    return (error as Error).message
  }
}

// Les candidats sont recalculés : le renderer ne désigne que des chemins, jamais ce qui est supprimé.
// La branche est gardée : seul le worktree disparaît.
export async function runCleanup(
  repo: string,
  rules: CleanupRules,
  paths: string[],
  activity: WorktreeActivity,
): Promise<CleanupReport> {
  const candidates = new Map((await previewCleanup(repo, rules)).map((candidate) => [candidate.path, candidate]))
  const report: CleanupReport = { removed: [], skipped: [] }
  for (const path of paths) {
    const candidate = candidates.get(path)
    const problem = candidate ? await removeOne(repo, candidate, activity) : NOT_CANDIDATE
    if (problem === null) report.removed.push(path)
    else report.skipped.push({ path, reason: problem })
  }
  return report
}

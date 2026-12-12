import type { CleanupCandidate, CleanupReason, CleanupReport } from '../../../shared/ipc'
import { runGit } from './git-env'
import { assertNoActivity, assertNotRestoring, type WorktreeActivity, whileRestoring } from './worktree-busy'
import { defaultBranchRef, dirtyFileCount, listWorktreeRecords, removeWorktree } from './worktrees'

const DAY_MS = 86_400_000
const SECOND_MS = 1000
const NOT_CANDIDATE = 'Ne correspond à aucune règle de nettoyage'
const DIRTY = 'Changements non commités : jamais supprimé'

const OWN_COMMIT_ENTRY = /^(commit( \(amend\))?|cherry-pick|am|revert):/

export type CleanupRules = { merged: boolean; inactiveDays: number | null }

async function isAncestor(repo: string, head: string, base: string): Promise<boolean> {
  return runGit(repo, ['merge-base', '--is-ancestor', head, base]).then(
    () => true,
    () => false,
  )
}

// Une branche créée puis jamais commitée est aussi « fusionnée » : le reflog doit contenir un commit propre.
// Un fast-forward ajoute une révision au reflog, mais ne constitue pas un commit propre à cette branche.
// Un commit de fusion est reconnu par ses deux parents : le message du reflog est traduit par git, pas le nombre de parents.
// shortcut: sans journal de références (core.logAllRefUpdates=false), rien n'est jugé fusionné ; à revoir si ce réglage se répand.
// shortcut: un fast-forward vers un commit de fusion créé ailleurs compte comme commit propre ; à revoir si le cas se présente.
async function hasOwnCommits(repo: string, branch: string): Promise<boolean> {
  const log = await runGit(repo, ['reflog', 'show', '--format=%gs%x00%p', `refs/heads/${branch}`]).catch(() => '')
  return log.split('\n').some((line) => {
    const [subject = '', parents = ''] = line.split('\0')
    return OWN_COMMIT_ENTRY.test(subject) || (subject.startsWith('merge ') && parents.split(' ').length >= 2)
  })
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

async function candidateFor(repo: string, base: string, worktree: Worktree, rules: CleanupRules, now: number) {
  const baseBranch = base.replace(/^refs\/(?:remotes\/origin|heads)\//, '')
  if (worktree.main || !worktree.branch || worktree.branch === baseBranch) return null
  const reasons = await reasonsFor(repo, base, worktree, rules, now)
  if (reasons.length === 0) return null
  const dirtyFiles = await dirtyFileCount(worktree.path)
  return { path: worktree.path, branch: worktree.branch, reasons, dirtyFiles } satisfies CleanupCandidate
}

const noRule = (rules: CleanupRules) => !rules.merged && rules.inactiveDays === null

// Lecture seule. Ni le worktree principal, ni la branche de base, ni un worktree détaché ne sont proposés.
export async function previewCleanup(repo: string, rules: CleanupRules, now = Date.now()): Promise<CleanupCandidate[]> {
  if (noRule(rules)) return []
  const base = await defaultBranchRef(repo)
  const candidates: CleanupCandidate[] = []
  for (const worktree of await listWorktreeRecords(repo)) {
    const candidate = await candidateFor(repo, base, worktree, rules, now)
    if (candidate) candidates.push(candidate)
  }
  return candidates
}

// Le worktree est réservé (`whileRestoring`) de la vérification à la suppression : tout lancement d'agent
// ou de terminal y est refusé. L'activité est relue une fois la réservation prise, juste avant de supprimer.
async function removeOne(repo: string, base: string, worktree: Worktree, rules: CleanupRules, activity: WorktreeActivity) {
  assertNotRestoring(worktree.path)
  return whileRestoring(worktree.path, async () => {
    assertNoActivity(worktree.path, activity)
    const candidate = await candidateFor(repo, base, worktree, rules, Date.now())
    if (!candidate) return NOT_CANDIDATE
    if (candidate.dirtyFiles > 0) return DIRTY
    assertNoActivity(worktree.path, activity)
    await removeWorktree(repo, worktree.path, { force: false })
    return null
  })
}

// Les candidats sont recalculés : le renderer ne désigne que des chemins, jamais ce qui est supprimé.
// La branche est gardée : seul le worktree disparaît.
export async function runCleanup(
  repo: string,
  rules: CleanupRules,
  paths: string[],
  activity: WorktreeActivity,
): Promise<CleanupReport> {
  const report: CleanupReport = { removed: [], skipped: [] }
  const base = noRule(rules) ? '' : await defaultBranchRef(repo)
  const worktrees = new Map((await listWorktreeRecords(repo)).map((worktree) => [worktree.path, worktree]))
  for (const path of paths) {
    const worktree = worktrees.get(path)
    const problem = worktree && base
      ? await removeOne(repo, base, worktree, rules, activity).catch((error: Error) => error.message)
      : NOT_CANDIDATE
    if (problem === null) report.removed.push(path)
    else report.skipped.push({ path, reason: problem })
  }
  return report
}

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { MergeState, PullRequestCheck, PullRequestContext, TaskPullRequest, WorktreePrState } from '../../../shared/ipc'
import { githubCliEnv, runGit } from '../projects/git-env'

const exec = promisify(execFile)
const GH_TIMEOUT_MS = 15_000
// Sans limite explicite, Node coupe la sortie à 1 Mio ; une longue liste d'issues peut dépasser cette taille.
export const GH_MAX_OUTPUT_BYTES = 16 * 1024 * 1024
const MAX_BUFFER_EXCEEDED = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
const NOT_MERGEABLE = 'La PR n’est pas prête à fusionner : CI verte et PR fusionnable requises.'
const BRANCH_CHANGED = 'La branche a changé. Rafraîchissez le panneau de contexte.'
const PUSH_REQUIRED = 'Poussez le commit courant vers GitHub avant de créer sa pull request.'
const PR_HISTORY_LIMIT = 100
const PR_BODY_LIMIT = 20_000
const HEAD_REF_PREFIX = 'refs/heads/'
const pullRequestUrl = z.string().regex(/^https:\/\/github\.com\/[a-z\d_.-]+\/[a-z\d_.-]+\/pull\/\d+$/i)
const pullRequest = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  url: pullRequestUrl,
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
  headRepository: z.object({ nameWithOwner: z.string() }).nullish(),
})
const rollup = z.array(z.object({
  state: z.string().nullish(),
  status: z.string().nullish(),
  conclusion: z.string().nullish(),
}))
const trackedPullRequest = pullRequest.extend({
  mergedAt: z.iso.datetime().nullish(),
  statusCheckRollup: rollup.nullish().catch(undefined),
})
const ciStates: Record<string, NonNullable<TaskPullRequest['ci']>> = {
  SUCCESS: 'pass',
  ERROR: 'fail', FAILURE: 'fail', TIMED_OUT: 'fail', ACTION_REQUIRED: 'fail', STARTUP_FAILURE: 'fail', STALE: 'fail',
  QUEUED: 'pending', IN_PROGRESS: 'pending', EXPECTED: 'pending', PENDING: 'pending', REQUESTED: 'pending', WAITING: 'pending',
  CANCELLED: 'cancel',
}

function summarizeCi(items: z.infer<typeof rollup> | null | undefined): TaskPullRequest['ci'] {
  const states = new Set(items?.map(({ state, status, conclusion }) =>
    ciStates[state ?? (status === 'COMPLETED' ? conclusion : status) ?? '']))
  return (['fail', 'pending', 'cancel', 'pass'] as const).find((state) => states.has(state)) ?? null
}
const checks = z.array(z.object({ name: z.string(), bucket: z.enum(['pass', 'fail', 'pending', 'skipping', 'cancel']) }))

export async function gh(repo: string, args: string[]) {
  const command = exec('gh', args, {
    cwd: repo, env: githubCliEnv(), timeout: GH_TIMEOUT_MS, maxBuffer: GH_MAX_OUTPUT_BYTES,
  })
  command.child.stdin?.end()
  try {
    const { stdout } = await command
    return { stdout: stdout.trim(), error: '', code: 0 }
  } catch (cause) {
    const { code, stdout, stderr, message } = cause as NodeJS.ErrnoException & { stdout?: string; stderr?: string }
    if (code === MAX_BUFFER_EXCEEDED)
      return { stdout: '', error: `La sortie de gh dépasse la limite de ${GH_MAX_OUTPUT_BYTES} octets.`, code }
    return { stdout: stdout?.trim() ?? '', error: stderr?.trim() || message || String(cause), code }
  }
}

async function currentBranch(repo: string): Promise<string> {
  return runGit(repo, ['branch', '--show-current'])
}

async function readChecks(repo: string, url: string) {
  const result = await gh(repo, ['pr', 'checks', url, '--json', 'name,bucket'])
  if (result.stdout && [0, 1, 8].includes(Number(result.code))) return checks.parse(JSON.parse(result.stdout))
  if (/^no checks reported\b/i.test(result.error)) return []
  throw new Error(result.error || 'GitHub ne renvoie aucun état de CI.')
}

function githubRepository(value: string): string | undefined {
  const url = URL.parse(value.replace(/^([\w.-]+@github\.com):/i, 'ssh://$1/'))
  if (!url || url.hostname !== 'github.com' || !['https:', 'ssh:'].includes(url.protocol)) return
  return /^\/([\w.-]+\/[\w.-]+)\/?$/.exec(url.pathname.replace(/\.git\/?$/, ''))?.[1]
}

async function resolveGithubRepository(repo: string): Promise<string> {
  const result = await gh(repo, ['repo', 'view', '--json', 'url'])
  if (result.code !== 0) throw new Error(result.error)
  const repository = githubRepository(z.object({ url: z.string() }).parse(JSON.parse(result.stdout)).url)
  if (!repository) throw new Error('La création de PR est disponible pour les dépôts GitHub.com.')
  return repository
}

export async function resolveBranchPullRequestRepository(repo: string): Promise<string | undefined> {
  if (await runGit(repo, ['remote'])) return resolveGithubRepository(repo)
}

async function pushBranchTarget(repo: string, branch: string) {
  const localRef = HEAD_REF_PREFIX + branch
  const upstream = await runGit(repo, [
    'for-each-ref', '--format=%(refname)%00%(upstream:remotename)%00%(upstream:remoteref)', localRef,
  ])
  // Git inclut aussi les références descendantes quand la branche exacte a été supprimée.
  const [, remote, configuredRef] = upstream.split('\n').find((line) => line.startsWith(localRef + '\0'))
    ?.split('\0') ?? []
  const ref = configuredRef || localRef
  if (remote === '.' || !ref.startsWith(HEAD_REF_PREFIX)) throw new Error(PUSH_REQUIRED)
  const pushUrls = await runGit(repo, ['remote', 'get-url', '--push', '--all', '--', remote || 'origin'])
  return { head: ref.slice(HEAD_REF_PREFIX.length), pushUrls: pushUrls.split('\n') }
}

async function pullRequestTarget(repo: string, branch: string, resolvedRepository?: string) {
  const [{ head, pushUrls }, repository] = await Promise.all([
    pushBranchTarget(repo, branch),
    resolvedRepository ?? resolveGithubRepository(repo),
  ])
  if (pushUrls.some((url) => githubRepository(url)?.toLowerCase() !== repository.toLowerCase()))
    throw new Error('Le distant de push doit viser le même dépôt GitHub. La création depuis un fork est hors périmètre.')
  return { repository, head }
}

type PullRequestTarget = Awaited<ReturnType<typeof pullRequestTarget>>

// `--head` de gh passe par la recherche GitHub : on exige donc le nom exact de la branche (headRefName).
// Une PR sans ce champ est écartée plutôt qu'adoptée.
async function listBranchPullRequests(repo: string, { repository, head }: PullRequestTarget, args: string[]) {
  const fields = args.indexOf('--json') + 1
  const withHeadName = args.map((arg, index) => index === fields ? `${arg},headRefName` : arg)
  const result = await gh(repo, ['pr', 'list', `--repo=github.com/${repository}`, `--head=${head}`, ...withHeadName])
  if (result.code !== 0) throw new Error(result.error)
  const list = z.array(z.object({ headRefName: z.string().nullish() }).loose()).parse(JSON.parse(result.stdout))
  return list.filter(({ headRefName }) => headRefName === head) as unknown
}

function sameRepository(pr: Pick<z.infer<typeof pullRequest>, 'headRepository'>, repository: string): boolean {
  return pr.headRepository?.nameWithOwner.toLowerCase() === repository.toLowerCase()
}

export async function readBranchPullRequest(
  repo: string, branch: string, startedAt: number, resolvedRepository?: string,
): Promise<TaskPullRequest | undefined> {
  const repository = resolvedRepository ?? (await resolveBranchPullRequestRepository(repo))
  if (!repository) return
  const target = await pullRequestTarget(repo, branch, repository)
  // shortcut: les 100 dernières PR de cette branche suffisent ; paginer si une branche est réutilisée davantage.
  const result = await listBranchPullRequests(repo, target, [
    '--state=all', `--limit=${PR_HISTORY_LIMIT}`, '--json', 'number,title,url,state,headRepository,mergedAt,statusCheckRollup',
  ])
  const matching = trackedPullRequest.array().parse(result).filter((pr) => sameRepository(pr, target.repository))
  // Une fusion antérieure au démarrage peut concerner une ancienne utilisation de la branche.
  const pr = matching.find(({ state }) => state === 'OPEN') ??
    matching.find(({ state, mergedAt }) => state === 'MERGED' && mergedAt && Date.parse(mergedAt) >= startedAt)
  if (pr && pr.state !== 'CLOSED') return { number: pr.number, state: pr.state, ci: summarizeCi(pr.statusCheckRollup) }
}

const worktreeRequest = pullRequest.pick({ state: true, headRepository: true }).extend({
  headRefOid: z.string().nullish(),
})

export async function readWorktreePrState(repo: string, branch: string, commit: string): Promise<WorktreePrState> {
  if (!await runGit(repo, ['remote'])) return 'none'
  const { head, pushUrls } = await pushBranchTarget(repo, branch)
  const repository = githubRepository(pushUrls[0] ?? '')
  if (!repository || pushUrls.some((url) => githubRepository(url)?.toLowerCase() !== repository.toLowerCase()))
    return 'unknown'
  const result = await listBranchPullRequests(repo, { repository, head }, [
    '--state=all', `--limit=${PR_HISTORY_LIMIT}`, '--json', 'state,headRepository,headRefOid',
  ])
  const matching = worktreeRequest.array().parse(result).filter((pr) => sameRepository(pr, repository))
  if (matching.some(({ state }) => state === 'OPEN')) return 'open'
  const ended = matching.find(({ headRefOid }) => headRefOid === commit)
  return ended?.state === 'MERGED' ? 'merged' : ended ? 'closed' : 'none'
}

async function draftFor(repo: string, branch: string, inferIssue: boolean, testedRevision?: string): Promise<PullRequestContext> {
  const [title = branch, ...parts] = (await runGit(repo, ['log', '-1', '--no-merges', '--format=%s%x00%b', testedRevision ?? `refs/heads/${branch}`, '--'])).split('\0')
  const body = parts.join('\0').trim()
  const issue = inferIssue ? /^(?:feat|fix|chore)\/(\d+)(?:-|$)/.exec(branch)?.[1] : undefined
  const closes = issue && `Closes #${issue}`
  // Une ligne coupée à la limite peut perdre une partie du numéro de ticket.
  const lastCompleteLine = body.length <= PR_BODY_LIMIT ? body.length : body.lastIndexOf('\n', PR_BODY_LIMIT)
  const completeBody = body.slice(0, Math.max(0, lastCompleteLine))
  const hasClosingLine = closes && completeBody.split('\n').some((line) => line.trim().toLowerCase() === closes.toLowerCase())
  const description = closes && !hasClosingLine
    ? [body.slice(0, PR_BODY_LIMIT - closes.length - 2), closes].filter(Boolean).join('\n\n')
    : body.slice(0, PR_BODY_LIMIT)
  return { kind: 'draft', branch, title: (title || branch).slice(0, 256), body: description }
}

// `expectedBranch` : la branche que l'appelant publie. Si HEAD en est parti, aucun contexte n'est lu :
// la PR d'une autre branche ne doit jamais être rendue.
export async function readPullRequest(
  repo: string, inferIssue: (branch: string) => boolean = () => true, expectedBranch?: string, testedRevision?: string,
): Promise<PullRequestContext> {
  const [branch, remotes] = await Promise.all([currentBranch(repo), runGit(repo, ['remote'])])
  if (expectedBranch !== undefined && branch !== expectedBranch) {
    return { kind: 'unavailable', message: 'La branche du worktree a changé.' }
  }
  if (!branch) return { kind: 'unavailable', message: 'Sélectionnez un worktree rattaché à une branche.' }
  if (!remotes) return { kind: 'unavailable', message: 'Aucun dépôt distant configuré.' }
  const target = await pullRequestTarget(repo, branch)
  if (testedRevision) await assertPublished(repo, target.repository, target.head, testedRevision)
  const pr = await readOpenBranchPullRequest(repo, target)
  if (!pr) return draftFor(repo, branch, inferIssue(branch), testedRevision)
  const { number, title, url, state } = pr
  return { kind: 'existing', number, title, url, state, checks: await readChecks(repo, url) }
}

async function readOpenBranchPullRequest(repo: string, target: PullRequestTarget) {
  const result = await listBranchPullRequests(repo, target, ['--state=open', '--json', 'number,title,url,state,headRepository'])
  return pullRequest.array().parse(result).find((pr) => pr.state === 'OPEN' && sameRepository(pr, target.repository))
}

export async function createPullRequest(
  repo: string, expectedBranch: string, title: string, body: string, testedRevision?: string,
) {
  const branch = await currentBranch(repo)
  if (branch !== expectedBranch) throw new Error(BRANCH_CHANGED)
  const { repository, head } = await pullRequestTarget(repo, branch)
  await assertPublished(repo, repository, head, testedRevision)
  if (await currentBranch(repo) !== branch) throw new Error(BRANCH_CHANGED)
  // shortcut: GitHub crée une PR depuis un nom de branche. La vérification est un instantané
  // jusqu'à ce que l'API accepte de conditionner la création à un SHA.
  const result = await gh(repo, [
    'pr', 'create', `--repo=github.com/${repository}`, `--head=${head}`, `--title=${title}`, `--body=${body}`,
  ])
  if (result.code !== 0) throw new Error(result.error)
  return { url: pullRequestUrl.parse(result.stdout) }
}

async function assertPublished(repo: string, repository: string, head: string, testedRevision?: string) {
  const ref = head.split('/').map(encodeURIComponent).join('/')
  const result = await gh(repo, ['api', '--hostname', 'github.com', `repos/${repository}/git/ref/heads/${ref}`])
  if (result.code !== 0) {
    if (/\(HTTP 404\)/.test(result.error)) throw new Error(PUSH_REQUIRED)
    throw new Error(result.error)
  }
  const remote = z.object({ object: z.object({ sha: z.string() }) }).parse(JSON.parse(result.stdout))
  const local = testedRevision ?? await runGit(repo, ['rev-parse', '--verify', 'HEAD'])
  if (remote.object.sha !== local) throw new Error(PUSH_REQUIRED)
}

const mergeChecks = z.array(z.discriminatedUnion('__typename', [
  z.object({
    __typename: z.literal('CheckRun'),
    name: z.string(),
    workflowName: z.string().optional(),
    detailsUrl: z.string().optional(),
    startedAt: z.string().optional(),
    completedAt: z.string().optional(),
    status: z.string(),
    conclusion: z.string(),
  }),
  z.object({
    __typename: z.literal('StatusContext'),
    context: z.string(),
    targetUrl: z.string().optional(),
    startedAt: z.string().optional(),
    state: z.string(),
  }),
]))

const mergeView = z.object({
  headRefOid: z.string().regex(/^[0-9a-f]{40}$/),
  baseRefName: z.string().min(1),
  number: z.number().int().positive(),
  url: pullRequestUrl,
  state: z.string(),
  isDraft: z.boolean(),
  mergeable: z.string(),
  mergeStateStatus: z.string(),
  statusCheckRollup: mergeChecks.nullable(),
})

function mergeCheck(check: z.infer<typeof mergeChecks>[number]): PullRequestCheck {
  if (check.__typename === 'StatusContext')
    return { name: check.context, bucket: ciStates[check.state] ?? 'pending' }
  const bucket = ['NEUTRAL', 'SKIPPED'].includes(check.conclusion)
    ? 'skipping'
    : ciStates[check.conclusion] ?? 'pending'
  return { name: check.name, bucket: check.status === 'COMPLETED' ? bucket : 'pending' }
}

export async function readMergeState(repo: string): Promise<MergeState> {
  const branch = await currentBranch(repo)
  if (!branch) throw new Error('Sélectionnez un worktree rattaché à une branche.')
  const target = await pullRequestTarget(repo, branch)
  const pr = await readOpenBranchPullRequest(repo, target)
  if (!pr || pr.url.toLowerCase() !== `https://github.com/${target.repository.toLowerCase()}/pull/${pr.number}`)
    throw new Error('Aucune pull request ouverte pour ce worktree.')

  // GitHub fournit la tête et ses checks dans la même réponse.
  const result = await gh(repo, [
    'pr', 'view', pr.url, '--json', 'headRefOid,baseRefName,number,url,state,isDraft,mergeable,mergeStateStatus,statusCheckRollup',
  ])
  if (result.code !== 0) throw new Error(result.error)
  const view = mergeView.parse(JSON.parse(result.stdout))
  if (view.url !== pr.url || view.number !== pr.number || await currentBranch(repo) !== branch)
    throw new Error(BRANCH_CHANGED)

  const snapshot = view.statusCheckRollup ?? []
  const checks = snapshot.map(mergeCheck)
  const green = checks.some(({ bucket }) => bucket === 'pass') &&
    checks.every(({ bucket }) => bucket === 'pass' || bucket === 'skipping')
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([pr.url, view.baseRefName, view.headRefOid, snapshot.map((check) => JSON.stringify(check)).sort()]))
    .digest('hex')

  return {
    sha: view.headRefOid, base: view.baseRefName, number: pr.number, url: pr.url, fingerprint, checks,
    ready: green && view.state === 'OPEN' && !view.isDraft &&
      view.mergeable === 'MERGEABLE' && view.mergeStateStatus === 'CLEAN',
  }
}

export async function mergePullRequest(repo: string, { sha, fingerprint }: Pick<MergeState, 'sha' | 'fingerprint'>): Promise<void> {
  const current = await readMergeState(repo)
  if (current.sha !== sha || current.fingerprint !== fingerprint)
    throw new Error('La tête de la PR, sa destination ou sa CI a changé. Vérifiez le nouvel état avant de confirmer.')
  if (!current.ready) throw new Error(NOT_MERGEABLE)
  // shortcut: gh verrouille la tête, mais le dernier contrôle de CI est un instantané.
  // Les vérifications GitHub obligatoires couvrent une évolution de la CI après cette lecture.
  const result = await gh(repo, ['pr', 'merge', current.url, '--merge', '--match-head-commit', sha])
  if (result.code !== 0) throw new Error(result.error)
}

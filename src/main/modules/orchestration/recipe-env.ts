import { spawn } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import { killGroup } from '../agents/read-only'
import { untrustedCodeEnv } from '../agents/agent-env'
import { NO_FSMONITOR, runGit } from '../projects/git-env'
import { checkedProjectPath, repoInfo } from '../projects/registry'
import { pushBranch } from '../review/commit'
import { createPullRequest, readPullRequest } from '../review/pull-request'

const TEST_TIMEOUT_MS = 15 * 60_000
// Seule la fin de la sortie est montrée quand les tests échouent.
const TEST_OUTPUT_CHARS = 64 * 1024
const TEST_TIMEOUT_MESSAGE = `npm test a dépassé le délai de ${TEST_TIMEOUT_MS / 60_000} min.`
const WORKTREE_CHANGED = 'Le worktree de la recette a disparu, changé de projet ou de branche : la recette repart de l’étape du worktree.'

type TestResult = { ok: boolean; output: string }

// shortcut: les tests sont `npm test` dans le worktree, comme le prescrit AGENTS.md ; une commande par projet viendra avec les réglages.
// Le code testé vient de l'agent : ni secret de l'appli, ni redirection GIT_*.
// npm tourne dans son propre groupe : un abandon (arrêt, fermeture), un délai ou un échec arrête aussi vitest, les navigateurs e2e…
export function runTests(worktreePath: string, signal: AbortSignal, timeoutMs = TEST_TIMEOUT_MS): Promise<TestResult> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn('npm', ['test'], {
      cwd: worktreePath, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...untrustedCodeEnv(), CI: '1' },
    })
    let output = ''
    let timedOut = false
    const keep = (chunk: Buffer) => { output = (output + chunk.toString('utf8')).slice(-TEST_OUTPUT_CHARS) }
    const stop = () => killGroup(child.pid)
    const timer = setTimeout(() => {
      timedOut = true
      stop()
    }, timeoutMs)
    const finish = (code: number | null, failure?: string) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      if (code !== 0) stop()
      if (signal.aborted) return reject(signal.reason)
      if (code === 0 && !timedOut) return resolve({ ok: true, output: '' })
      const reason = timedOut ? TEST_TIMEOUT_MESSAGE : failure
      resolve({ ok: false, output: [output.trim(), reason].filter(Boolean).join('\n') || `npm test a échoué (code ${code}).` })
    }
    signal.addEventListener('abort', stop, { once: true })
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    // Un descendant peut garder stdout ouvert et retarder close : on tue le groupe dès la sortie en échec.
    child.once('exit', (code, exitSignal) => { if (code !== 0 || exitSignal) stop() })
    child.once('error', (error) => finish(null, error.message))
    child.once('close', (code) => finish(code))
  })
}

export async function revision(worktreePath: string): Promise<string | null> {
  const head = () => runGit(worktreePath, ['rev-parse', '--verify', 'HEAD'])
  const before = await head()
  const status = await runGit(worktreePath, [...NO_FSMONITOR, 'status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'])
  return !status && await head() === before ? before : null
}

const sameFolder = async (a: string, b: string) => (await realpath(a)) === (await realpath(b))

// Interroge le dossier lui-même, pas le registre de Git : une entrée périmée ne compte pas. Ce doit être la racine
// d'un worktree lié du dépôt du projet, sur la branche attendue.
export async function checkWorktree(
  db: DatabaseSync, run: { projectId: string; worktreePath: string | null; branch: string | null },
): Promise<void> {
  const path = run.worktreePath
  if (!path || !run.branch) throw new Error(WORKTREE_CHANGED)
  const project = await repoInfo(await checkedProjectPath(db, run.projectId))
  try {
    const query = (...args: string[]) => runGit(path, args)
    const [common, own, top, branch] = await Promise.all([
      query('rev-parse', '--path-format=absolute', '--git-common-dir'),
      query('rev-parse', '--path-format=absolute', '--git-dir'),
      query('rev-parse', '--show-toplevel'),
      query('symbolic-ref', '--short', 'HEAD'),
    ])
    if (common === project.gitDir && own !== common && branch === run.branch && await sameFolder(top, path)) return
  } catch {
    // dossier absent ou qui n'est plus un dépôt : même conclusion
  }
  throw new Error(WORKTREE_CHANGED)
}

// Pousse la branche et ouvre la PR (« Closes #n » vient du brouillon). Jamais de fusion.
// Le worktree est revérifié juste avant le push : le chemin a pu changer depuis l'étape précédente.
export async function openPullRequest(
  db: DatabaseSync, run: { projectId: string; worktreePath: string | null; branch: string | null },
  testedRevision: string, signal: AbortSignal,
): Promise<{ url: string } | null> {
  await checkWorktree(db, run)
  const { worktreePath, branch } = run as { worktreePath: string; branch: string }
  if (await revision(worktreePath) !== testedRevision) return null
  signal.throwIfAborted()
  await pushBranch(worktreePath, branch, testedRevision)
  if (await revision(worktreePath) !== testedRevision) return null
  signal.throwIfAborted()
  const context = await readPullRequest(worktreePath, undefined, branch, testedRevision)
  if (context.kind === 'unavailable') throw new Error(context.message)
  if (context.kind === 'existing') return { url: context.url }
  signal.throwIfAborted()
  return createPullRequest(worktreePath, context.branch, context.title, context.body, testedRevision)
}

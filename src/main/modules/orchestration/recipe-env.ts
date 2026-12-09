import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { realpath } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import { untrustedCodeEnv } from '../agents/agent-env'
import { NO_FSMONITOR, runGit } from '../projects/git-env'
import { checkedProjectPath, repoInfo } from '../projects/registry'
import { pushBranch } from '../review/commit'
import { createPullRequest, readPullRequest } from '../review/pull-request'

const exec = promisify(execFile)
const TEST_TIMEOUT_MS = 15 * 60_000
const TEST_MAX_OUTPUT_BYTES = 8 * 1024 * 1024
const WORKTREE_CHANGED = 'Le worktree de la recette a disparu, changé de projet ou de branche : la recette repart de l’étape du worktree.'

// shortcut: les tests sont `npm test` dans le worktree, comme le prescrit AGENTS.md ; une commande par projet viendra avec les réglages.
// Le code testé vient de l'agent : ni secret de l'appli, ni redirection GIT_*.
export async function runTests(worktreePath: string, signal: AbortSignal): Promise<{ ok: boolean; output: string }> {
  try {
    await exec('npm', ['test'], {
      cwd: worktreePath, signal, timeout: TEST_TIMEOUT_MS, maxBuffer: TEST_MAX_OUTPUT_BYTES, env: { ...untrustedCodeEnv(), CI: '1' },
    })
    return { ok: true, output: '' }
  } catch (error) {
    const { stdout = '', stderr = '', message, name } = error as { stdout?: string; stderr?: string; message: string; name: string }
    if (name === 'AbortError') throw error
    return { ok: false, output: `${stdout}\n${stderr}`.trim() || message }
  }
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

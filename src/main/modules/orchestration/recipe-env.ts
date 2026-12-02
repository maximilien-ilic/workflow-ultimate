import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { realpath } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import { runGit } from '../projects/git-env'
import { checkedProjectPath } from '../projects/registry'
import { listWorktrees } from '../projects/worktrees'
import { pushBranch } from '../review/commit'
import { createPullRequest, readPullRequest } from '../review/pull-request'

const exec = promisify(execFile)
const TEST_TIMEOUT_MS = 15 * 60_000
const TEST_MAX_OUTPUT_BYTES = 8 * 1024 * 1024
const WORKTREE_CHANGED = 'Le worktree de la recette a disparu, changé de projet ou de branche : la recette repart de l’étape du worktree.'
const BRANCH_CHANGED = 'La branche du worktree a changé : la recette repart de l’étape du worktree.'
const UNCOMMITTED = 'Des changements ne sont pas commités : commitez-les dans la vue Revue, puis reprenez la recette.'

// shortcut: les tests sont `npm test` dans le worktree, comme le prescrit AGENTS.md ; une commande par projet viendra avec les réglages.
export async function runTests(worktreePath: string, signal: AbortSignal): Promise<{ ok: boolean; output: string }> {
  try {
    await exec('npm', ['test'], {
      cwd: worktreePath, signal, timeout: TEST_TIMEOUT_MS, maxBuffer: TEST_MAX_OUTPUT_BYTES, env: { ...process.env, CI: '1' },
    })
    return { ok: true, output: '' }
  } catch (error) {
    const { stdout = '', stderr = '', message, name } = error as { stdout?: string; stderr?: string; message: string; name: string }
    if (name === 'AbortError') throw error
    return { ok: false, output: `${stdout}\n${stderr}`.trim() || message }
  }
}

const sameFolder = async (a: string, b: string) =>
  a === b || (await realpath(a).catch(() => a)) === (await realpath(b).catch(() => b))

// Le chemin mémorisé doit encore être un worktree lié de ce projet, sur la branche attendue.
export async function checkWorktree(
  db: DatabaseSync, run: { projectId: string; worktreePath: string | null; branch: string | null },
): Promise<void> {
  const repo = await checkedProjectPath(db, run.projectId)
  const worktrees = await listWorktrees(repo)
  const found = run.worktreePath
    ? await Promise.all(worktrees.map(async (worktree) => (await sameFolder(worktree.path, run.worktreePath!)) ? worktree : null))
    : []
  const worktree = found.find(Boolean)
  if (!worktree || worktree.main || worktree.branch !== run.branch) throw new Error(WORKTREE_CHANGED)
}

// Pousse la branche et ouvre la PR (« Closes #n » vient du brouillon). Jamais de fusion.
export async function openPullRequest(worktreePath: string, branch: string): Promise<{ url: string }> {
  if (await runGit(worktreePath, ['status', '--porcelain'])) throw new Error(UNCOMMITTED)
  await pushBranch(worktreePath)
  const context = await readPullRequest(worktreePath)
  if (context.kind === 'unavailable') throw new Error(context.message)
  if (context.kind === 'existing') return { url: context.url }
  if (context.branch !== branch) throw new Error(BRANCH_CHANGED)
  return createPullRequest(worktreePath, context.branch, context.title, context.body)
}

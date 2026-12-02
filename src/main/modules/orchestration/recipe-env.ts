import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { runGit } from '../projects/git-env'
import { pushBranch } from '../review/commit'
import { createPullRequest, readPullRequest } from '../review/pull-request'

const exec = promisify(execFile)
const TEST_TIMEOUT_MS = 15 * 60_000
const TEST_MAX_OUTPUT_BYTES = 8 * 1024 * 1024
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

// Pousse la branche et ouvre la PR (« Closes #n » vient du brouillon). Jamais de fusion.
export async function openPullRequest(worktreePath: string): Promise<{ url: string }> {
  if (await runGit(worktreePath, ['status', '--porcelain'])) throw new Error(UNCOMMITTED)
  await pushBranch(worktreePath)
  const context = await readPullRequest(worktreePath)
  if (context.kind === 'unavailable') throw new Error(context.message)
  if (context.kind === 'existing') return { url: context.url }
  return createPullRequest(worktreePath, context.branch, context.title, context.body)
}

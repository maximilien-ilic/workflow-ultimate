import { createHash } from 'node:crypto'
import { NO_FSMONITOR, runGit } from '../projects/git-env'
import { worktreeFileFingerprint } from './changes'
import { readPushUpstream } from './commit'
import { reviewGuards } from './guards'

async function commitState(repo: string, paths: string[]) {
  const index = await runGit(repo, [...NO_FSMONITOR, '--literal-pathspecs', 'ls-files', '--stage', '-z', '--', ...paths])
  const files = []
  for (const path of paths) files.push([path, await worktreeFileFingerprint(repo, path)])
  return { index, files }
}

async function pushState(repo: string, branch: string) {
  const { upstreamRemote, upstreamRef } = branch ? await readPushUpstream(repo, branch) : {}
  const remote = upstreamRemote || 'origin'
  const [urls, tracked] = await Promise.all([
    runGit(repo, ['remote', 'get-url', '--push', '--all', '--', remote]).catch(() => ''),
    runGit(repo, ['rev-parse', '--verify', '@{upstream}']).catch(() =>
      runGit(repo, ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/remotes/origin'])),
  ])
  return { remote, ref: upstreamRef || branch, urls, tracked }
}

async function fingerprint(repo: string, paths?: string[]) {
  const [head, branch] = await Promise.all([
    runGit(repo, ['rev-parse', '--verify', 'HEAD']).catch(() => ''),
    runGit(repo, ['symbolic-ref', '--quiet', 'HEAD']).catch(() => ''),
  ])
  const state = paths ? await commitState(repo, paths) : await pushState(repo, branch)
  return createHash('sha256').update(JSON.stringify({ head, branch, state })).digest('hex')
}

export async function guardAnalysis(repo: string, paths?: string[]) {
  const { before, alerts, after } = await (async () => {
    const before = await fingerprint(repo, paths)
    const alerts = await reviewGuards(repo, paths)
    const after = await fingerprint(repo, paths)
    return { before, alerts, after }
  })().catch(() => {
    throw new Error('Impossible d’analyser les changements avant le commit ou le push.')
  })
  if (before !== after) throw new Error('Les changements ont évolué pendant l’analyse. Vérifiez à nouveau les changements.')
  return { alerts, fingerprint: after }
}

import type { DatabaseSync } from 'node:sqlite'
import { fixCiPrompt } from '../../../shared/fix-error-prompt'
import type { CommitProgress } from '../../../shared/ipc'
import type { AgentSessions } from '../agents/sessions'
import type { AgentKind } from '../agents/socket'
import { checkedProjectRepo, getProject, repoInfo } from '../projects/registry'
import { assertNotRestoring } from '../projects/worktree-busy'
import { listWorktreeRecords } from '../projects/worktrees'
import { handle } from '../shell/ipc'
import { changedFiles, fileVersions, insideWorktree } from './changes'
import { commitChanges, pushBranch } from './commit'
import { createReviewComments } from './comments'
import { guardAnalysis } from './guard-analysis'
import { reviewGuards } from './guards'
import { createPullRequest, mergePullRequest, readMergeState, readPullRequest, readWorktreePrState } from './pull-request'
import { requestReview } from './reviewer'
import { createWorktreePrCache } from './worktree-pr-cache'
import { readWorktreeFile, writeWorktreeFile } from './worktree-files'

// Le renderer désigne un worktree ; on vérifie qu'il appartient bien à ce projet avant toute lecture.
async function checkedWorktreeRecord(projectPath: string, worktreePath: string) {
  const worktrees = await listWorktreeRecords(projectPath)
  const worktree = worktrees.find(({ path }) => path === worktreePath)
  if (!worktree)
    throw new Error(`${worktreePath} n'est pas un worktree de ce projet`)
  return worktree
}

export async function checkedWorktree(db: DatabaseSync, projectId: string, worktreePath: string) {
  return (await checkedWorktreeRecord(getProject(db, projectId).path, worktreePath)).path
}

export async function checkedMutationWorktree(db: DatabaseSync, projectId: string, worktreePath: string) {
  const project = await checkedProjectRepo(db, projectId)
  const worktree = await checkedWorktreeRecord(project.path, worktreePath)
  const target = await repoInfo(worktree.path)
  if (target.gitDir !== project.gitDir)
    throw new Error(`${worktree.path} n’est plus un worktree de ce projet`)
  if (target.checkoutRoot !== worktree.path)
    throw new Error(`${worktree.path} ne correspond pas à la racine du worktree`)
  return worktree.path
}

export function registerReviewHandlers(
  db: DatabaseSync, agents: Pick<AgentSessions, 'hasActiveTurn' | 'reviewAuthor' | 'writeReview'>,
  ownsLocalBranch: (projectId: string, branch: string) => boolean,
  bins: Record<AgentKind, string>,
  onPullRequestMerged: () => void = () => undefined,
): void {
  const comments = createReviewComments(db)
  const reviewing = new Set<string>()
  handle('review:comments', async (target) => {
    await checkedWorktree(db, target.projectId, target.worktreePath)
    return comments.list(target)
  })
  handle('review:addComment', async ({ projectId, worktreePath, path, line, side, body }) => {
    const target = { projectId, worktreePath: await checkedMutationWorktree(db, projectId, worktreePath) }
    comments.add(target, { path: insideWorktree(target.worktreePath, path), line, side, body })
    return comments.list(target)
  })
  handle('review:sendComments', async ({ projectId, worktreePath, sessionId }, event) => {
    const target = { projectId, worktreePath: await checkedMutationWorktree(db, projectId, worktreePath) }
    await comments.send(target, (message) => agents.writeReview(sessionId, target.worktreePath, event.sender, message))
    return comments.list(target)
  })
  handle('review:requestReview', async ({ projectId, worktreePath, sessionId }, { sender }) => {
    const worktree = await checkedMutationWorktree(db, projectId, worktreePath)
    assertNotRestoring(worktree)
    if (reviewing.has(worktree)) throw new Error('Une relecture est déjà en cours dans ce worktree.')
    const author = agents.reviewAuthor(sessionId, worktree, sender)
    const reviewer = author === 'claude-code' ? 'codex' : 'claude-code'
    reviewing.add(worktree)
    try {
      const { accepted, ignored, omittedFiles } = await requestReview(worktree, reviewer, bins)
      if (accepted.length) {
        await checkedMutationWorktree(db, projectId, worktree)
        comments.addFindings({ projectId, worktreePath: worktree }, reviewer, accepted)
      }
      const result = { added: accepted.length, ignored }
      return omittedFiles.length ? { ...result, omittedFiles } : result
    } finally {
      reviewing.delete(worktree)
    }
  })
  handle('review:changes', async ({ projectId, worktreePath }) => {
    const { base, mergeBase, files } = await changedFiles(await checkedWorktree(db, projectId, worktreePath))
    return { base, mergeBase, files }
  })
  handle('review:comparison', async ({ projectId, worktreePath }) =>
    changedFiles(await checkedWorktree(db, projectId, worktreePath)),
  )
  handle('review:guards', async ({ projectId, worktreePath, paths }) => {
    const worktree = await checkedMutationWorktree(db, projectId, worktreePath)
    const selection = paths?.map((path) => insideWorktree(worktree, path))
    // Les erreurs Git peuvent contenir des extraits de la sortie analysée.
    return reviewGuards(worktree, selection).catch(() => {
      throw new Error('Impossible d’analyser les changements avant le commit ou le push.')
    })
  })
  handle('review:guardAnalysis', async ({ projectId, worktreePath, paths }) => {
    const worktree = await checkedMutationWorktree(db, projectId, worktreePath)
    return guardAnalysis(worktree, paths?.map((path) => insideWorktree(worktree, path)))
  })
  // shortcut: le main ne revérifie pas l’empreinte après l’analyse du formulaire, à revoir si un autre appelant de commit/push apparaît.
  handle('review:commit', async ({ projectId, worktreePath, message, paths }, event) => {
    const worktree = await checkedMutationWorktree(db, projectId, worktreePath)
    const selection = paths?.map((path) => insideWorktree(worktree, path))
    const sha = await commitChanges(worktree, message, selection, (output) => {
      const frame = event.senderFrame
      if (frame && !frame.isDestroyed() && !frame.detached)
        frame.send('review:commitProgress', { projectId, worktreePath, output } satisfies CommitProgress)
    })
    return { sha }
  })
  handle('review:push', async ({ projectId, worktreePath }) => ({
    output: await pushBranch(await checkedMutationWorktree(db, projectId, worktreePath)),
  }))
  const worktreePr = createWorktreePrCache(readWorktreePrState)
  handle('review:worktreePrState', async ({ projectId, worktreePath }) =>
    worktreePr(worktreePath, () => checkedWorktreeRecord(getProject(db, projectId).path, worktreePath)),
  )
  handle('review:pr', async ({ projectId, worktreePath }) =>
    readPullRequest(await checkedWorktree(db, projectId, worktreePath), (branch) => !ownsLocalBranch(projectId, branch)),
  )
  // Prépare seulement le texte : l'envoi reste une action explicite de l'utilisateur.
  handle('fixError:ci', async ({ projectId, worktreePath }) => {
    const pr = await readPullRequest(await checkedWorktree(db, projectId, worktreePath))
    if (pr.kind !== 'existing') throw new Error('Aucune pull request ouverte pour ce worktree.')
    const failing = pr.checks.filter(({ bucket }) => bucket === 'fail').map(({ name }) => name)
    return { prompt: fixCiPrompt({ title: pr.title, url: pr.url, failing }) }
  })
  handle('review:mergeState', async ({ projectId, worktreePath }) =>
    readMergeState(await checkedWorktree(db, projectId, worktreePath)),
  )
  handle('review:mergePr', async ({ projectId, worktreePath, sha, fingerprint }) => {
    const worktree = await checkedMutationWorktree(db, projectId, worktreePath)
    await mergePullRequest(worktree, { sha, fingerprint })
    onPullRequestMerged()
    return null
  })
  handle('review:createPr', async ({ projectId, worktreePath, branch, title, body }) =>
    createPullRequest(await checkedMutationWorktree(db, projectId, worktreePath), branch, title, body),
  )
  handle('review:file', async ({ projectId, worktreePath, mergeBase, file }) => {
    const { binary, before, after } = await fileVersions(await checkedWorktree(db, projectId, worktreePath), mergeBase, file)
    return { binary, before, after }
  })
  handle('review:readFile', async ({ projectId, worktreePath, path }) =>
    readWorktreeFile(await checkedWorktree(db, projectId, worktreePath), path),
  )
  handle('review:writeFile', async ({ projectId, worktreePath, path, content, fingerprint }) => {
    const worktree = await checkedMutationWorktree(db, projectId, worktreePath)
    assertNotRestoring(worktree)
    if (agents.hasActiveTurn(worktree))
      throw new Error('Un agent travaille dans ce worktree : attendez la fin de son tour avant d’enregistrer.')
    return writeWorktreeFile(worktree, path, content, fingerprint)
  })
}

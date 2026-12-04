import type { DatabaseSync } from 'node:sqlite'
import type { AgentSessions } from '../agents/sessions'
import { checkedProjectRepo, getProject, repoInfo } from '../projects/registry'
import { listWorktreeRecords } from '../projects/worktrees'
import { handle } from '../shell/ipc'
import { changedFiles, fileVersions, insideWorktree } from './changes'
import { commitChanges, pushBranch } from './commit'
import { createReviewComments } from './comments'
import { reviewGuards } from './guards'
import { createPullRequest, readPullRequest, readWorktreePrState } from './pull-request'
import { createWorktreePrCache } from './worktree-pr-cache'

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
  db: DatabaseSync, agents: AgentSessions, ownsLocalBranch: (projectId: string, branch: string) => boolean,
): void {
  const comments = createReviewComments(db)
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
  // shortcut: le formulaire applique les garde-fous, faire bloquer le main si un autre appelant de commit/push apparaît.
  handle('review:commit', async ({ projectId, worktreePath, message, paths }) => {
    const worktree = await checkedMutationWorktree(db, projectId, worktreePath)
    return { sha: await commitChanges(worktree, message, paths?.map((path) => insideWorktree(worktree, path))) }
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
  handle('review:createPr', async ({ projectId, worktreePath, branch, title, body }) =>
    createPullRequest(await checkedMutationWorktree(db, projectId, worktreePath), branch, title, body),
  )
  handle('review:file', async ({ projectId, worktreePath, mergeBase, file }) =>
    fileVersions(await checkedWorktree(db, projectId, worktreePath), mergeBase, file),
  )
}

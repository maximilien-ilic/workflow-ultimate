import type { DatabaseSync } from 'node:sqlite'
import type { TaskPullRequest } from '../../../shared/ipc'
import { NO_PENDING_GATE } from './tasks'
import { checkedProjectPath } from '../projects/registry'
import { readBranchPullRequest, resolveBranchPullRequestRepository } from '../review/pull-request'

export const TASK_PR_POLL_INTERVAL_MS = 30_000
const MAX_CONCURRENT_PROJECTS = 4
const MAX_CACHED_PULL_REQUESTS = 200

type Candidate = {
  id: number
  projectId: string
  sessionId: string
  branch: string
  startedAt: number
  status: 'doing' | 'review'
}

function candidates(db: DatabaseSync): Candidate[] {
  return db
    .prepare(
      `
    SELECT tasks.id, project_id AS projectId, agent_session_id AS sessionId, agent_branch AS branch,
           agent_sessions.created_at AS startedAt, tasks.status
    FROM tasks JOIN agent_sessions ON agent_sessions.id = tasks.agent_session_id
    WHERE tasks.status IN ('doing', 'review') AND agent_branch IS NOT NULL AND agent_sessions.state = 'done'
  `,
    )
    .all() as Candidate[]
}

// La PR fusionnée et son dernier état CI suivent la tâche en base : le cache mémoire ne survit pas à un redémarrage.
function moveTask(db: DatabaseSync, task: Candidate, status: 'review' | 'done', pr: TaskPullRequest): boolean {
  return Boolean(
    db
      .prepare(
        `
    UPDATE tasks SET status = ?, pr_number = ?, pr_ci = ?
    WHERE id = ? AND project_id = ? AND status = ? AND agent_session_id = ? AND agent_branch = ?
      AND EXISTS (SELECT 1 FROM agent_sessions WHERE id = tasks.agent_session_id AND state = 'done')
      AND ${NO_PENDING_GATE}
  `,
      )
      .run(status, ...storedPullRequest(status, pr), task.id, task.projectId, task.status, task.sessionId, task.branch).changes,
  )
}

const storedPullRequest = (status: 'review' | 'done', { number, ci }: TaskPullRequest) =>
  status === 'done' ? [number, ci] : [null, null]

export type PullRequestChange = (projectId: string, branch: string, pr: TaskPullRequest | undefined, previous: TaskPullRequest | null) => void

export function createTaskTransitions(
  db: DatabaseSync,
  notify: (projectId: string) => void,
  onMerged: (projectId: string) => void = () => undefined,
  onPullRequestChange: PullRequestChange = () => undefined,
) {
  let closed = false
  let requested = false
  let running: Promise<void> | undefined
  const cache = new Map<number, { branch: string; sessionId: string; pr: TaskPullRequest }>()
  const stillCandidate = db.prepare(`
    SELECT 1 FROM tasks JOIN agent_sessions ON agent_sessions.id = tasks.agent_session_id
    WHERE tasks.id = ? AND tasks.status = ? AND agent_session_id = ? AND agent_branch = ?
    AND agent_sessions.state = 'done'
  `)

  function pullRequest(id: number, branch: string | null, sessionId: string | null): TaskPullRequest | null {
    const entry = cache.get(id)
    return entry && entry.branch === branch && entry.sessionId === sessionId ? entry.pr : null
  }

  function updatePullRequest(task: Candidate, pr: TaskPullRequest | undefined): boolean {
    const previous = pullRequest(task.id, task.branch, task.sessionId)
    cache.delete(task.id)
    if (pr) {
      cache.set(task.id, { branch: task.branch, sessionId: task.sessionId, pr })
      if (cache.size > MAX_CACHED_PULL_REQUESTS) cache.delete(cache.keys().next().value!)
    }
    const changed = previous?.number !== pr?.number || previous?.state !== pr?.state || previous?.ci !== pr?.ci
    if (changed) onPullRequestChange(task.projectId, task.branch, pr, previous)
    return changed
  }

  async function verifyProject([projectId, tasks]: [string, Candidate[]]): Promise<void> {
    let repo: string
    let repository: string | undefined
    try {
      repo = await checkedProjectPath(db, projectId)
      if (closed) return
      repository = await resolveBranchPullRequestRepository(repo)
    } catch (error) {
      if (!closed) console.warn(`Dépôt du projet ${projectId} indisponible : ${String(error)}`)
      return
    }
    if (!repository) return

    for (const task of tasks) {
      if (closed) return
      try {
        const pr = await readBranchPullRequest(repo, task.branch, task.startedAt, repository)
        if (closed) return
        if (!stillCandidate.get(task.id, task.status, task.sessionId, task.branch)) continue
        const refreshed = updatePullRequest(task, pr)
        const next = pr?.state === 'MERGED' ? 'done' : 'review'
        // La tâche peut avoir été déplacée ou la session reprise pendant la lecture réseau.
        const moved = Boolean(pr && task.status !== next && moveTask(db, task, next, pr!))
        if (refreshed || moved) notify(projectId)
        if (moved && next === 'done') onMerged(projectId)
      } catch (error) {
        if (!closed) console.warn(`État PR de la tâche ${task.id} indisponible : ${String(error)}`)
      }
    }
  }

  async function reconcile(): Promise<void> {
    while (requested && !closed) {
      requested = false
      const projects = new Map<string, Candidate[]>()
      for (const task of candidates(db)) {
        const group = projects.get(task.projectId)
        if (group) group.push(task)
        else projects.set(task.projectId, [task])
      }
      const pending = projects.entries()
      const scan = async () => {
        for (const project of pending) {
          if (closed) break
          await verifyProject(project)
        }
      }
      await Promise.all(Array.from({ length: Math.min(projects.size, MAX_CONCURRENT_PROJECTS) }, scan))
    }
  }

  function refresh(): Promise<void> {
    if (closed) return Promise.resolve()
    requested = true
    return (running ??= Promise.resolve()
      .then(reconcile)
      .finally(() => {
        running = undefined
        if (requested && !closed) return refresh()
      }))
  }

  return {
    refresh,
    pullRequest,
    close: () => {
      closed = true
    },
  }
}

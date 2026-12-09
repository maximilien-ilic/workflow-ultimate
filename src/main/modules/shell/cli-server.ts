import type { DatabaseSync } from 'node:sqlite'
import type { Socket } from 'node:net'
import { z } from 'zod'
import type { AgentSession, Project, Task } from '../../../shared/ipc'
import type { AgentSessions } from '../agents/sessions'
import { servePrivateSocket, type AgentSocket } from '../agents/socket'
import { createTasks, parseTaskRow, taskColumns } from '../orchestration/tasks'
import { getProject, listProjects, repoInfo } from '../projects/registry'
import { listWorktrees } from '../projects/worktrees'

const MAX_ID_LENGTH = 4096
const id = z.string().min(1).max(MAX_ID_LENGTH)
const cliRequestSchema = z.discriminatedUnion('command', [
  z.strictObject({ command: z.literal('projects.list') }),
  z.strictObject({ command: z.literal('terminals.list') }),
  z.strictObject({ command: z.literal('worktrees.list'), projectId: id.optional() }),
  z.strictObject({ command: z.literal('tasks.list'), projectId: id.optional() }),
  z.strictObject({ command: z.literal('context'), sessionId: id }),
])

export type CliRequest = z.output<typeof cliRequestSchema>
export type CliResponse = { ok: true; data: unknown } | { ok: false; error: string }
type CliHandler = (request: CliRequest) => Promise<unknown>
type OpenTerminal = { id: string; cwd: string; pid: number | null }
type CliSources = { terminals: { list(): OpenTerminal[] }; agents: Pick<AgentSessions, 'sessionByHook'> }

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function answer(line: string, handle: CliHandler): Promise<CliResponse> {
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return { ok: false, error: 'Requête CLI illisible' }
  }
  const parsed = cliRequestSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: 'Requête CLI invalide' }
  try {
    return { ok: true, data: await handle(parsed.data) }
  } catch (error) {
    return { ok: false, error: message(error) }
  }
}

// Une requête par connexion : la réponse tient sur une ligne JSON, puis le serveur ferme.
export function startCliSocket(path: string, handle: CliHandler, warn: (text: string) => void): Promise<AgentSocket> {
  const reply = (line: string, client: Socket) =>
    void answer(line, handle).then((response) => client.end(JSON.stringify(response) + '\n'))
  return servePrivateSocket(path, reply, warn)
}

async function projectOfFolder(db: DatabaseSync, cwd: string): Promise<Project | null> {
  const info = await repoInfo(cwd).catch(() => null)
  const row = info && (db.prepare('SELECT id FROM projects WHERE git_dir = ?').get(info.gitDir) as { id: string } | undefined)
  return row ? getProject(db, row.id) : null
}

async function agentContext(db: DatabaseSync, session: AgentSession) {
  const row = db.prepare(`SELECT project_id AS projectId, ${taskColumns} FROM tasks WHERE agent_session_id = ?`)
    .get(session.id) as (Omit<Task, 'labels'> & { projectId: string; labels: string | null }) | undefined
  const task = row ? parseTaskRow(row) : null
  const project = task ? getProject(db, task.projectId) : await projectOfFolder(db, session.cwd)
  return { session, project, task }
}

async function worktreesOf(projects: Project[], strict: boolean) {
  const listed = await Promise.allSettled(
    projects.map(async ({ id, path }) => (await listWorktrees(path)).map((worktree) => ({ projectId: id, ...worktree }))),
  )
  const failed = listed.find((result) => result.status === 'rejected')
  if (strict && failed) throw failed.reason
  // shortcut: sans --project, un projet dont le dépôt a disparu est omis en silence ; ajouter un champ d'erreur si les agents en ont besoin.
  return listed.flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
}

export function cliHandlers(db: DatabaseSync, { terminals, agents }: CliSources): CliHandler {
  const tasks = createTasks(db)
  const projectsOf = (projectId?: string) => (projectId ? [getProject(db, projectId)] : listProjects(db))
  return async (request) => {
    switch (request.command) {
      case 'projects.list':
        return listProjects(db)
      case 'terminals.list':
        return terminals.list()
      case 'worktrees.list':
        return worktreesOf(projectsOf(request.projectId), request.projectId !== undefined)
      case 'tasks.list':
        return projectsOf(request.projectId).flatMap(({ id }) => tasks.list(id).map((task) => ({ projectId: id, ...task })))
      case 'context': {
        const session = agents.sessionByHook(request.sessionId)
        if (!session) throw new Error("Session d'agent inconnue ou terminée")
        return agentContext(db, session)
      }
    }
  }
}

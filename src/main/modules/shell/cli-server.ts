import type { DatabaseSync } from 'node:sqlite'
import type { Socket } from 'node:net'
import { z } from 'zod'
import { maxAgentPromptLength, type AgentSession, type Project, type Task } from '../../../shared/ipc'
import type { AgentSessions } from '../agents/sessions'
import { servePrivateSocket, type AgentSocket } from '../agents/socket'
import type { createAgentQueue } from '../orchestration/agent-queue'
import { sendToSession } from '../orchestration/send-and-wait'
import { createTasks, parseTaskRow, taskColumns } from '../orchestration/tasks'
import { getProject, listProjects, repoInfo } from '../projects/registry'
import { listWorktrees } from '../projects/worktrees'
import { lastLines, waitForTerminal, type TerminalActivity } from '../terminals/inspect'
import { MAX_READ_LINES, MAX_WAIT_SECONDS } from './cli'

const MAX_ID_LENGTH = 4096
const id = z.string().min(1).max(MAX_ID_LENGTH)
const cliRequestSchema = z.discriminatedUnion('command', [
  z.strictObject({ command: z.literal('projects.list') }),
  z.strictObject({ command: z.literal('terminals.list') }),
  z.strictObject({ command: z.literal('terminals.read'), terminalId: id, lines: z.int().min(1).max(MAX_READ_LINES) }),
  z.strictObject({
    command: z.literal('terminals.wait'),
    terminalId: id,
    until: z.enum(['exit', 'idle']),
    timeoutSeconds: z.int().min(1).max(MAX_WAIT_SECONDS),
  }),
  z.strictObject({ command: z.literal('sessions.list') }),
  z.strictObject({
    command: z.literal('sessions.send'),
    sessionId: id,
    callerSessionId: id.optional(),
    message: z.string().trim().min(1).max(maxAgentPromptLength),
    timeoutSeconds: z.int().min(1).max(MAX_WAIT_SECONDS).optional(),
  }),
  z.strictObject({ command: z.literal('worktrees.list'), projectId: id.optional() }),
  z.strictObject({ command: z.literal('tasks.list'), projectId: id.optional() }),
  z.strictObject({ command: z.literal('context'), sessionId: id }),
])

export type CliRequest = z.output<typeof cliRequestSchema>
// Le serveur ne renvoie qu'un code (invalid_request, not_found, internal) : le détail d'une erreur
// (chemins, diagnostics git) reste dans le journal de l'appli.
// message : texte fixe d'un refus, sans détail interne.
export type CliResponse = { ok: true; data: unknown } | { ok: false; error: string; message?: string }
// signal : abandonné quand le client se déconnecte, pour qu'une attente ne lui survive pas.
type CliHandler = (request: CliRequest, signal?: AbortSignal) => Promise<unknown>
type OpenTerminal = { id: string; cwd: string; pid: number | null }
type Terminals = {
  list(): OpenTerminal[]
  activity(id: string): TerminalActivity | undefined
  output(id: string): Promise<string>
}
type CliSources = {
  terminals: Terminals
  agents: Pick<AgentSessions, 'sessionByHook' | 'liveState'>
  queue: Pick<ReturnType<typeof createAgentQueue>, 'sendMany' | 'list'>
}

const INVALID_REQUEST = { ok: false, error: 'invalid_request' } as const

export class CliNotFoundError extends Error {}
export class CliInvalidRequestError extends Error {}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

function parseRequest(line: string): CliRequest | null {
  try {
    return cliRequestSchema.safeParse(JSON.parse(line)).data ?? null
  } catch {
    return null
  }
}

async function answer(line: string, handle: CliHandler, warn: (text: string) => void, signal: AbortSignal): Promise<CliResponse> {
  const request = parseRequest(line)
  if (!request) return INVALID_REQUEST
  try {
    return { ok: true, data: await handle(request, signal) }
  } catch (error) {
    if (!signal.aborted) warn(`Commande CLI ${request.command} en échec : ${message(error)}`)
    if (error instanceof CliInvalidRequestError) return { ...INVALID_REQUEST, message: error.message }
    return { ok: false, error: error instanceof CliNotFoundError ? 'not_found' : 'internal' }
  }
}

// Une requête par connexion : la réponse tient sur une ligne JSON, puis le serveur ferme.
export function startCliSocket(path: string, handle: CliHandler, warn: (text: string) => void): Promise<AgentSocket> {
  const reply = (line: string, client: Socket) => {
    const gone = new AbortController()
    client.once('close', () => gone.abort())
    void answer(line, handle, warn, gone.signal).then((response) => client.end(JSON.stringify(response) + '\n'))
  }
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

function openSessions(db: DatabaseSync, agents: CliSources['agents']) {
  const rows = db.prepare('SELECT id, agent, cwd FROM agent_sessions ORDER BY updated_at DESC')
    .all() as Pick<AgentSession, 'id' | 'agent' | 'cwd'>[]
  return rows.flatMap((row) => {
    const state = agents.liveState(row.id)
    return state ? [{ ...row, state }] : []
  })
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

export function cliHandlers(db: DatabaseSync, { terminals, agents, queue }: CliSources): CliHandler {
  const tasks = createTasks(db)
  const knownProject = (projectId: string) => {
    try {
      return getProject(db, projectId)
    } catch {
      throw new CliNotFoundError(`Projet ${projectId} inconnu`)
    }
  }
  const projectsOf = (projectId?: string) => (projectId ? [knownProject(projectId)] : listProjects(db))
  const knownTerminal = (terminalId: string) => {
    const activity = terminals.activity(terminalId)
    if (!activity) throw new CliNotFoundError(`Terminal ${terminalId} inconnu`)
    return activity
  }
  return async (request, signal) => {
    switch (request.command) {
      case 'projects.list':
        return listProjects(db)
      case 'terminals.list':
        return terminals.list()
      case 'terminals.read': {
        knownTerminal(request.terminalId)
        return { id: request.terminalId, lines: lastLines(await terminals.output(request.terminalId), request.lines) }
      }
      case 'terminals.wait': {
        const activity = knownTerminal(request.terminalId)
        const result = await waitForTerminal(activity, request.until, request.timeoutSeconds * 1000, signal)
        return { id: request.terminalId, ...result }
      }
      case 'sessions.list':
        return openSessions(db, agents)
      case 'sessions.send': {
        const { sessionId, message, timeoutSeconds, callerSessionId } = request
        // shortcut: garde-fou contre l'erreur, pas une frontière de sécurité ; un agent qui retire WU_SESSION_ID peut s'auto-bloquer jusqu'au délai (≤ 600 s), à revoir si le socket authentifie l'appelant
        if (callerSessionId && agents.sessionByHook(callerSessionId)?.id === sessionId)
          throw new CliInvalidRequestError('Un agent ne peut pas s’envoyer un message à lui-même : son tour attendrait la commande.')
        if (!agents.liveState(sessionId)) throw new CliNotFoundError("Session d'agent inconnue ou fermée")
        return sendToSession(queue, agents, { sessionId, message, timeoutSeconds }, signal)
      }
      case 'worktrees.list':
        return worktreesOf(projectsOf(request.projectId), request.projectId !== undefined)
      case 'tasks.list':
        return projectsOf(request.projectId).flatMap(({ id }) => tasks.list(id).map((task) => ({ projectId: id, ...task })))
      case 'context': {
        const session = agents.sessionByHook(request.sessionId)
        if (!session) throw new CliNotFoundError("Session d'agent inconnue ou terminée")
        return agentContext(db, session)
      }
    }
  }
}

import { homedir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { SessionHit, SessionSearchResult } from '../../../shared/ipc'
import { appDirectory } from '../shell/paths'
import { handle } from '../shell/ipc'
import { searchSessions, sessionRoots } from './session-search'

// Claude Code reprend l'id de la session de l'appli ; Codex garde le sien dans external_id.
export function linkSessions(db: DatabaseSync, hits: SessionHit[]): SessionHit[] {
  const owner = db.prepare('SELECT id FROM agent_sessions WHERE id = ? OR external_id = ?')
  return hits.map((hit) => {
    if (hit.source === 'terminal') return hit
    const found = owner.get(hit.id, hit.id) as { id: string } | undefined
    return found ? { ...hit, sessionId: found.id } : hit
  })
}

export function registerSessionSearch(db: DatabaseSync, scrollbackDirectory: string) {
  const roots = sessionRoots(homedir(), scrollbackDirectory, process.env, join(appDirectory('data'), 'accounts'))
  let active: { controller: AbortController; result: Promise<SessionSearchResult> } | undefined
  handle('palette:searchSessions', async ({ query }) => {
    active?.controller.abort()
    const previous = active?.result
    const controller = new AbortController()
    const { signal } = controller
    const result = Promise.resolve(previous).catch(() => undefined).then(() => {
      signal.throwIfAborted()
      return searchSessions(query, roots, undefined, signal)
    })
    active = { controller, result }
    try {
      const { hits, unavailable } = await result
      signal.throwIfAborted()
      return { hits: linkSessions(db, hits), unavailable }
    } catch (error) {
      if (signal.aborted) return { hits: [], unavailable: false }
      throw error
    } finally {
      if (active?.controller === controller) active = undefined
    }
  })
}

import { homedir } from 'node:os'
import type { DatabaseSync } from 'node:sqlite'
import type { SessionHit } from '../../../shared/ipc'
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
  handle('palette:searchSessions', async ({ query }) => {
    const { hits, unavailable } = await searchSessions(query, sessionRoots(homedir(), scrollbackDirectory))
    return { hits: linkSessions(db, hits), unavailable }
  })
}

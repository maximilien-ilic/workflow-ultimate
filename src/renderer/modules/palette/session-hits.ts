import type { SessionHit } from '../../../shared/ipc'
import { agentLabel } from '../../../shared/agent-label'
import type { Command } from './commands'

const sourceLabel: Record<SessionHit['source'], string> = {
  'claude-code': agentLabel['claude-code'],
  codex: agentLabel.codex,
  terminal: 'Terminal',
}
const DATE_LENGTH = 10

// shortcut: un journal sans session de l'appli ne se rouvre pas (pas de reprise hors de l'appli), à revoir si on le demande.
export function sessionHitCommands(hits: readonly SessionHit[], open: (hit: SessionHit) => void): Command[] {
  return hits.map((hit, index) => {
    const origin = hit.source === 'terminal' || hit.sessionId ? '' : ' · hors de l’appli'
    const parts = [sourceLabel[hit.source], hit.project, hit.date.slice(0, DATE_LENGTH), hit.excerpt]
    return {
      id: `session-hit-${index}`,
      title: `${parts.filter(Boolean).join(' · ')}${origin}`,
      run: () => { if (hit.source === 'terminal' || hit.sessionId) open(hit) },
    }
  })
}

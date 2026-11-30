import type { AgentSession, AgentState } from '../../../shared/ipc'
import type { CityAgent } from './city-data'

const maxMascots = 30
const priority: Record<AgentState, number> = {
  waiting: 0,
  error: 1,
  working: 2,
  done: 3,
  starting: 4,
}

export function openCitySessions(
  sessions: readonly AgentSession[],
  panes: ReadonlyMap<string, AgentSession>,
  hasPane: (id: string) => boolean,
): AgentSession[] {
  const active = new Map(panes)
  for (const session of sessions) {
    const pane = panes.get(session.id)
    if (!session.terminalId && !pane) continue
    const terminalId =
      session.terminalId && hasPane(session.terminalId) ? session.terminalId : (pane?.terminalId ?? null)
    active.set(session.id, { ...session, terminalId })
  }
  return [...active.values()]
}

export function selectCityMascots<T extends CityAgent>(
  agents: readonly T[],
  worktrees: ReadonlySet<string>,
): T[] {
  return agents
    .filter(
      ({ session }) => session.state === 'waiting' || session.state === 'done' || worktrees.has(session.cwd),
    )
    .sort(
      (a, b) =>
        priority[a.session.state] - priority[b.session.state] ||
        b.session.updatedAt - a.session.updatedAt ||
        a.session.id.localeCompare(b.session.id),
    )
    .slice(0, maxMascots)
}

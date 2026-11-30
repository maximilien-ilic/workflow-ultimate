import { expect, it } from 'vitest'
import type { AgentSession, AgentState } from '../../../shared/ipc'
import { openCitySessions, selectCityMascots } from './agent-selection'

function session(id: string, state: AgentState, updatedAt = 0, cwd = '/worktree'): AgentSession {
  return { id, agent: 'codex', cwd, state, terminalId: null, updatedAt }
}

it('garde les sessions vivantes et celles dont le volet est ouvert, même terminées', () => {
  const history = session('history', 'done')
  const attached = session('attached', 'done')
  const live = { ...session('live', 'working'), terminalId: 'current' }
  expect(
    openCitySessions(
      [history, attached, live],
      new Map([['attached', { ...attached, terminalId: 'restored' }]]),
      () => false,
    ),
  ).toEqual([
    { ...attached, terminalId: 'restored' },
    { ...live, terminalId: null },
  ])
})

it('préserve le volet du terminal vivant lors d’une reprise', () => {
  const resumed = { ...session('resumed', 'working'), terminalId: 'new' }
  expect(
    openCitySessions(
      [resumed],
      new Map([['resumed', { ...resumed, terminalId: 'old' }]]),
      (id) => id === 'new',
    ),
  ).toEqual([resumed])
})

it('limite la 3D à 30 par état puis par dernière mise à jour', () => {
  const agents = [
    ...Array.from({ length: 30 }, (_, i) => session(String(i), 'done', i)),
    session('working', 'working'),
    session('error', 'error'),
    session('waiting', 'waiting'),
  ].map((session) => ({ session }))
  const selected = selectCityMascots(agents, new Set(['/worktree']))
  expect(selected).toHaveLength(30)
  expect(selected.slice(0, 4).map(({ session }) => session.id)).toEqual(['waiting', 'error', 'working', '29'])
  expect(selected.at(-1)?.session.id).toBe('3')
  expect(agents).toHaveLength(33)
})

it('conserve la place pour l’attente et l’auberge pour les sessions terminées sans worktree connu', () => {
  const agents = (['waiting', 'error', 'working', 'done', 'starting'] as const).map((state) => ({
    session: session(state, state),
  }))
  expect(selectCityMascots(agents, new Set()).map(({ session }) => session.state)).toEqual([
    'waiting',
    'done',
  ])
})

it('garde un volet ancien absent de l’instantané borné du processus principal', () => {
  const old = { ...session('old', 'done'), terminalId: 'pane' }
  expect(openCitySessions([], new Map([['old', old]]), () => true)).toEqual([old])
})

import { useSyncExternalStore } from 'react'
import { terminalStore } from '../terminals/terminal-store'
import { agentStore, stateLabel } from './agent-store'
import { AgentPortrait } from './AgentPortrait'
import { AgentStateIcon } from './AgentStateIcon'
import { sortForOverview } from './overview'

const launchTime = (ms: number) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

export function AgentSidebar() {
  useSyncExternalStore(agentStore.subscribe, agentStore.version)
  useSyncExternalStore(terminalStore.subscribe, terminalStore.get)
  const agents = sortForOverview(agentStore.openPanes())

  return (
    <section className="sidebar-agents" aria-label="Agents de l’atelier">
      <h2>Agents</h2>
      {agents.length === 0 && <p>Aucun agent lancé.</p>}
      <ul>
        {agents.map(([id, info]) => (
          <li key={id}>
            <button type="button" className="agent-sidebar-entry" onClick={() => terminalStore.showPane(id)}>
              <AgentPortrait {...info} size={30} />
              <strong><AgentStateIcon state={info.state} /> {info.title}</strong>
              <small>{stateLabel[info.state].text} · {launchTime(info.startedAt)}</small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

const counts = [
  { state: 'waiting', singular: 'attend', plural: 'attendent' },
  { state: 'working', singular: 'au travail', plural: 'au travail' },
  { state: 'done', singular: 'terminé', plural: 'terminés' },
  { state: 'error', singular: 'en erreur', plural: 'en erreur' },
] as const

export function AgentCounts() {
  useSyncExternalStore(agentStore.subscribe, agentStore.version)
  useSyncExternalStore(terminalStore.subscribe, terminalStore.get)
  const agents = agentStore.openPanes()

  const active = agents.some(([, { exited, state }]) => !exited && state !== 'done' && state !== 'error')

  return (
    <ul className="shell-counts" aria-label="Compteurs d’agents">
      {counts.map(({ state, singular, plural }) => {
        const count = agents.filter(([, info]) => {
          if (state === 'done' || state === 'error') return info.state === state
          return !info.exited && (info.state === state || (state === 'working' && info.state === 'starting'))
        }).length
        if (count === 0 && (active || state === 'error')) return null
        return <li key={state} data-state={state}><AgentStateIcon state={state} /> {count} {count === 1 ? singular : plural}</li>
      })}
    </ul>
  )
}

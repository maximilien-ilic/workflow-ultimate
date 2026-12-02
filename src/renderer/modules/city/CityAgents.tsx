import type { AgentActivity } from '../../../shared/ipc'
import type { Ref } from 'react'
import { agentLabel } from '../../../shared/agent-label'
import { AgentStateIcon } from '../agents/AgentStateIcon'
import { stateLabel } from '../agents/agent-store'
import { Button, Panel } from '../shell/design-primitives'
import type { CityAgent, CityWorktree } from './city-data'
import { speciesFor, type Species } from './placement'
import { BubbleEditor } from './BubbleEditor'
import type { useBubbles } from './use-bubbles'

const glyphs: Record<Species, string> = {
  renard: '🦊',
  héron: '🐦',
  loutre: '🦦',
  ours: '🐻',
  hibou: '🦉',
}

const activityLabels: Record<AgentActivity, string> = {
  code: 'Modification de fichiers',
  tests: 'Tests',
  review: 'Lecture et recherche',
  other: 'Autre activité',
}

export type ListedAgent = CityAgent & { tree: string; label: string; species: Species }

export function listAgents(agents: readonly CityAgent[], worktrees: readonly CityWorktree[]) {
  const trees = new Map(worktrees.map(({ path, label, project }) => [path, `${project} · ${label}`]))
  const names = agents.map(({ session }) => `${agentLabel[session.agent]} · ${speciesFor(session.id)}`)
  const counts = new Map<string, number>()
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
  return agents
    .map((agent, index): ListedAgent => {
      const { session } = agent
      const name = names[index]!
      return {
        ...agent,
        label: counts.get(name)! > 1 ? `${name} · ${session.id.slice(0, 8)}` : name,
        tree: trees.get(session.cwd) ?? session.cwd,
        species: speciesFor(session.id),
      }
    })
    .sort((a, b) => Number(b.session.state === 'waiting') - Number(a.session.state === 'waiting'))
}

function AgentDetails({ agent }: { agent: ListedAgent }) {
  const { state, model, effort } = agent.session
  return (
    <dl className="city-agent-details">
      <dt>État</dt>
      <dd>
        <AgentStateIcon state={state} /> {stateLabel[state].text}
      </dd>
      {agent.activity && (
        <>
          <dt>Activité</dt>
          <dd>{activityLabels[agent.activity]}</dd>
        </>
      )}
      {model && (
        <>
          <dt>Modèle</dt>
          <dd>{effort ? `${model}, effort ${effort}` : model}</dd>
        </>
      )}
      <dt>Tâche</dt>
      <dd>{agent.task ?? 'Aucune tâche liée'}</dd>
      <dt>Worktree</dt>
      <dd>{agent.tree}</dd>
    </dl>
  )
}

export function CityAgents({
  agents,
  selected,
  portrait,
  bubbles,
  onSelect,
  onOpenTerminal,
}: {
  agents: readonly ListedAgent[]
  selected?: ListedAgent
  portrait: Ref<HTMLDivElement>
  bubbles: ReturnType<typeof useBubbles>
  onSelect: (id: string) => void
  onOpenTerminal: (id: string) => void
}) {
  return (
    <aside className="city-agents" aria-label="Agents de la ville">
      {selected && (
        <Panel className="city-agent-sheet" id="city-agent-sheet" aria-label="Fiche de l’agent">
          <div
            className="city-portrait"
            ref={portrait}
            role="img"
            aria-label={`Portrait de la mascotte : ${selected.species}`}
          >
            <span aria-hidden="true">{glyphs[selected.species]}</span>
          </div>
          <h2 aria-live="polite">{selected.label}</h2>
          <AgentDetails agent={selected} />
          <BubbleEditor sessionId={selected.session.id} notes={bubbles.bySession.get(selected.session.id) ?? []} bubbles={bubbles} />
          {selected.session.terminalId ? (
            <Button onClick={() => onOpenTerminal(selected.session.terminalId!)}>Ouvrir le terminal</Button>
          ) : (
            <p className="city-muted">Aucun terminal ouvert.</p>
          )}
        </Panel>
      )}
      <Panel className="city-agent-list" aria-label="Liste des agents">
        <h2>Agents</h2>
        {agents.length === 0 && <p className="city-muted">Aucune session d’agent.</p>}
        <ul>
          {agents.map((agent) => (
            <li key={agent.session.id}>
              <Button
                aria-pressed={selected?.session.id === agent.session.id}
                aria-controls="city-agent-sheet"
                onClick={() => onSelect(agent.session.id)}
              >
                {agent.label}
              </Button>
              <AgentDetails agent={agent} />
            </li>
          ))}
        </ul>
      </Panel>
    </aside>
  )
}

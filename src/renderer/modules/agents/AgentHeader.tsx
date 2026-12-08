import { useEffect, useState } from 'react'
import { agentLabel } from '../../../shared/agent-label'
import { terminalStore } from '../terminals/terminal-store'
import { resumedTitle } from './resumed-title'
import { stateLabel, startAgent, type AgentInfo } from './agent-store'
import { AgentPortrait } from './AgentPortrait'
import { AgentStateIcon } from './AgentStateIcon'
import { elapsed } from './elapsed'

export function AgentHeader({ terminalId, info, cwd, branch, onClose }: {
  terminalId: string
  info: AgentInfo
  cwd: string
  branch?: string
  onClose: () => void
}) {
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const { text } = stateLabel[info.state]

  return (
    <section className="agent-header" data-state={info.state} aria-label={`Agent ${agentLabel[info.agent]}`}>
      <AgentPortrait {...info} size={28} />
      <strong>{agentLabel[info.agent]}</strong>
      <span className="agent-state" role="status">
        <AgentStateIcon state={info.state} /> {text}
      </span>
      {branch && <span className="agent-branch" title={branch}>{branch}</span>}
      <span className="agent-duration">{elapsed(info.startedAt, now)}</span>
      <div className="agent-actions">
        {!info.exited && (
          // Échap interrompt le tour en cours (Claude Code et Codex), sans quitter la session.
          <button onClick={() => void window.wu.invoke('terminal:write', { id: terminalId, data: '\x1b' })}>
            Interrompre
          </button>
        )}
        {info.exited && (
          <button
            onClick={() =>
              void startAgent(cwd, info.title, { agent: info.agent, resumeOf: info.sessionId }).then(
                (id) => terminalStore.openAttachedTab(cwd, resumedTitle(info.title), id),
                (e: unknown) => setError(`Reprise impossible : ${String(e)}`),
              )
            }
          >
            Reprendre
          </button>
        )}
        <button onClick={onClose}>Fermer</button>
      </div>
      {error && <span role="alert">{error}</span>}
    </section>
  )
}

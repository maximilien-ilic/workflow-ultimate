import { useEffect, useState } from 'react'
import { agentLabel } from '../../../shared/agent-label'
import { terminalStore } from '../terminals/terminal-store'
import { stateLabel, startAgent, type AgentInfo } from './agent-store'
import { AgentStateIcon } from './AgentStateIcon'

function elapsed(since: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - since) / 1000))
  return seconds < 3600
    ? `${Math.floor(seconds / 60)} min ${seconds % 60} s`
    : `${Math.floor(seconds / 3600)} h ${Math.floor(seconds / 60) % 60} min`
}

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
                (id) => terminalStore.openAttachedTab(cwd, `${info.title} (reprise)`, id),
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

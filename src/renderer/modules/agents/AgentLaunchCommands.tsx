import { useEffect, useState } from 'react'
import { agentLabel } from '../../../shared/agent-label'
import type { AgentSession } from '../../../shared/ipc'
import { registerCommand } from '../palette/commands'
import { selectionLabel, type WorktreeSelection } from '../projects/workspace'
import { startAgentTab } from './agent-store'

const agents: readonly AgentSession['agent'][] = ['claude-code', 'codex']

export function AgentLaunchCommands({
  selection,
  refresh,
}: {
  selection: WorktreeSelection | undefined
  refresh: () => Promise<void>
}) {
  const [error, setError] = useState('')
  const cwd = selection?.worktree.path
  const label = selection && selectionLabel(selection)

  useEffect(() => {
    if (!cwd || !label) return
    const unregister = agents.map((agent) =>
      registerCommand({
        id: `agents.start-${agent}`,
        title: `Lancer ${agentLabel[agent]}`,
        run() {
          setError('')
          void startAgentTab(cwd, label, agent)
            .then(refresh)
            .catch((cause: unknown) => setError(`Lancement impossible : ${String(cause)}`))
        },
      }),
    )
    return () => unregister.forEach((remove) => remove())
  }, [cwd, label, refresh])

  return error ? <p role="alert">{error}</p> : null
}

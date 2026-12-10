import { useEffect, useState } from 'react'
import { agentLabel } from '../../../shared/agent-label'
import type { AgentSession } from '../../../shared/ipc'
import { registerCommand } from '../palette/commands'
import { selectionLabel, type WorktreeSelection } from '../projects/workspace'
import { startAgentTab, startOtherAgentCliTab } from './agent-store'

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
    let active = true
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
    void window.wu.invoke('agents:availableCli', {}).then((available) => {
      if (!active) return
      for (const { id, command } of available)
        unregister.push(registerCommand({
          id: `agents.start-${id}`,
          title: `Lancer ${id} (${command})`,
          run() {
            setError('')
            void startOtherAgentCliTab(cwd, label, id)
              .catch((cause: unknown) => setError(`Lancement impossible : ${String(cause)}`))
          },
        }))
    }).catch((cause: unknown) => setError(`Détection des CLI impossible : ${String(cause)}`))
    return () => {
      active = false
      unregister.forEach((remove) => remove())
    }
  }, [cwd, label, refresh])

  return error ? <p role="alert">{error}</p> : null
}

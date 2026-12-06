import { MessageSquareReply, Terminal, X } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { iconSize } from '../shell/icon-size'
import { agentLabel } from '../../../shared/agent-label'
import { registerCommand } from '../palette/commands'
import { terminalStore } from '../terminals/terminal-store'
import { lastLines, mountedTerminals } from '../terminals/terminal-instances'
import { agentStore, stateLabel } from './agent-store'
import { AgentPortrait } from './AgentPortrait'
import { AgentStateIcon } from './AgentStateIcon'
import { elapsed } from './elapsed'
import { nextWaiting, sortForOverview } from './overview'
import { AgentPromptQueue } from './AgentPromptQueue'
import { fixSelectionPrompt } from '../../../shared/fix-error-prompt'
import { prepareInAgentOverview, promptDraft } from './prompt-draft'
import { PromptSendForm } from './PromptSendForm'
import { useAgentQueue } from './use-agent-queue'
import './agent-overview.css'

export const overviewTitle = 'Vue d’ensemble des agents'
export const overviewShortcut = 'Ctrl+Shift+A'

export function AgentOverview() {
  const dialog = useRef<HTMLDialogElement>(null)
  useSyncExternalStore(agentStore.subscribe, agentStore.version)
  useSyncExternalStore(terminalStore.subscribe, terminalStore.get)
  const [now, setNow] = useState(Date.now)
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const queue = useAgentQueue()
  const draft = useSyncExternalStore(promptDraft.subscribe, promptDraft.get)

  useEffect(() => {
    const removeOverview = registerCommand({
      id: 'agents.overview',
      title: overviewTitle,
      keybinding: overviewShortcut,
      run() {
        setNow(Date.now())
        dialog.current?.showModal()
      },
    })
    const removeNext = registerCommand({
      id: 'agents.next-waiting',
      title: 'Agent suivant en attente',
      keybinding: 'Ctrl+Shift+J',
      run() {
        const next = nextWaiting(sortForOverview(agentStore.openPanes()), terminalStore.activePane())
        if (next) terminalStore.showPane(next)
      },
    })
    const removeFix = registerCommand({
      id: 'agents.fix-selection',
      title: 'Corriger l’erreur sélectionnée dans le terminal',
      run() {
        const selection = mountedTerminals.get(terminalStore.activePane() ?? '')?.getSelection() ?? ''
        try {
          prepareInAgentOverview(fixSelectionPrompt(selection))
        } catch (error) {
          window.alert((error as Error).message)
        }
      },
    })
    // La sortie du terminal n'émet pas d'événement React.
    const timer = setInterval(() => {
      if (dialog.current?.open) setNow(Date.now())
    }, 1000)
    return () => {
      removeOverview()
      removeNext()
      removeFix()
      clearInterval(timer)
    }
  }, [])

  const agents = sortForOverview(agentStore.openPanes())
  const targets = agents.filter(([, info]) => checked.has(info.sessionId) && !info.exited)
  const toggle = (sessionId: string) =>
    setChecked((current) => {
      const next = new Set(current)
      if (!next.delete(sessionId)) next.add(sessionId)
      return next
    })
  return (
    <dialog ref={dialog} className="agent-overview" aria-label={overviewTitle}>
      <h2>Agents</h2>
      {agents.length === 0 && <p>Aucun agent lancé.</p>}
      {agents.length > 0 && <PromptSendForm targets={targets} />}
      {queue.error && <p role="alert">{queue.error}</p>}
      <ul>
        {agents.map(([terminalId, info]) => {
          const { text } = stateLabel[info.state]
          const waiting = info.state === 'waiting'
          const action = waiting ? 'Répondre' : 'Ouvrir le terminal'
          return (
            <li key={terminalId} className="agent-overview-card" data-state={info.state}>
              <header>
                <AgentPortrait sessionId={info.sessionId} agent={info.agent} size={64} />
                <div>
                  <h3>{info.title}</h3>
                  <p>{agentLabel[info.agent]}</p>
                  <p><AgentStateIcon state={info.state} /> <span>{text}</span></p>
                </div>
              </header>
              <pre aria-label="Dernières lignes du terminal">{lastLines(terminalId, 5).join('\n') || 'Aucune sortie pour le moment.'}</pre>
              <AgentPromptQueue sessionId={info.sessionId} title={info.title} state={info.state} items={queue.items}
                canQueue={!info.exited} draft={draft.text} />
              <footer>
                <label>
                  <input type="checkbox" checked={checked.has(info.sessionId)} disabled={info.exited}
                    onChange={() => toggle(info.sessionId)} />
                  {' '}Choisir {info.title}
                </label>
                <span>{elapsed(info.startedAt, now)}</span>
                <button type="button" className={waiting ? 'primary-action' : undefined}
                  aria-label={waiting ? `Répondre à ${info.title}` : `Ouvrir le terminal de ${info.title}`}
                  onClick={() => {
                    dialog.current?.close()
                    terminalStore.showPane(terminalId)
                  }}>
                  {waiting ? <MessageSquareReply size={iconSize.small} aria-hidden="true" /> : <Terminal size={iconSize.small} aria-hidden="true" />} {action}
                </button>
              </footer>
            </li>
          )
        })}
      </ul>
      <button type="button" onClick={() => dialog.current?.close()}><X size={iconSize.small} aria-hidden="true" /> Fermer</button>
    </dialog>
  )
}

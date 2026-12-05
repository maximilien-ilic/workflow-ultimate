import { RefreshCw } from 'lucide-react'
import { agentLabel } from '../../../shared/agent-label'
import { creditLevel, type AgentCredits, type CreditLevel } from '../../../shared/credits'
import type { ScheduledPrompt } from '../../../shared/schedule'
import type { AgentInfo } from './agent-store'
import { formatTime, windowLabel } from './automation-format'

const levelLabel: Record<CreditLevel, string> = { sufficient: 'Suffisants', low: 'Bas', exhausted: 'Épuisés' }

type Props = {
  credits: AgentCredits[]
  scheduled: ScheduledPrompt[]
  sessions: [string, AgentInfo][]
  onRefresh: () => void
  onArm: (sessionId: string) => void
  onCancel: (id: number) => void
}

export function CreditsPanel({ credits, scheduled, sessions, onRefresh, onArm, onCancel }: Props) {
  const resumes = new Map(scheduled.filter(({ kind, state }) => kind === 'resume' && state === 'pending').map((item) => [item.sessionId, item]))
  return (
    <section aria-labelledby="home-credits">
      <h3 id="home-credits">Crédits</h3>
      <ul>
        {credits.map((entry) => (
          <li key={entry.agent} className="automation-credit">
            <strong>{agentLabel[entry.agent]}</strong>
            {entry.status === 'known' ? (
              <>
                <span>{levelLabel[creditLevel(entry.windows)]}</span>
                <ul className="automation-windows">
                  {entry.windows.map((window) => (
                    <li key={window.windowMinutes ?? window.usedPercent}>
                      {windowLabel(window)} : {Math.round(window.usedPercent)} %
                      {window.resetsAt !== null && ` · renouvelé ${formatTime(window.resetsAt)}`}
                    </li>
                  ))}
                </ul>
              </>
            ) : <span className="home-empty">Inconnus : {entry.reason}</span>}
            {sessions.filter(([, info]) => info.agent === entry.agent && !info.exited).map(([terminalId, info]) => {
              const armed = resumes.get(info.sessionId)
              return armed ? (
                <button key={terminalId} type="button" onClick={() => onCancel(armed.id)}>
                  Annuler la reprise de {info.title} ({formatTime(armed.runAt)})
                </button>
              ) : (
                <button key={terminalId} type="button" disabled={entry.status !== 'known' || creditLevel(entry.windows) !== 'exhausted'}
                  onClick={() => onArm(info.sessionId)}>
                  Reprendre {info.title} à l’heure annoncée
                </button>
              )
            })}
          </li>
        ))}
      </ul>
      <button type="button" onClick={onRefresh}><RefreshCw aria-hidden="true" size={14} /> Actualiser</button>
    </section>
  )
}

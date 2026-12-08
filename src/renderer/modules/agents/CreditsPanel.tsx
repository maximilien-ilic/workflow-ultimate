import { RefreshCw } from 'lucide-react'
import { iconSize } from '../shell/icon-size'
import { agentLabel } from '../../../shared/agent-label'
import { creditLevel, exhaustedUntil, type AgentCredits, type CreditLevel } from '../../../shared/credits'
import type { ScheduledPrompt } from '../../../shared/schedule'
import type { AgentInfo } from './agent-store'
import { formatTime, scheduledStateLabel, windowLabel } from './automation-format'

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
  const openTitles = new Map(sessions.filter(([, info]) => !info.exited).map(([, info]) => [info.sessionId, info.title]))
  const resumes = new Map(scheduled.filter(({ kind, state }) => kind === 'resume' && state === 'pending').map((item) => [item.sessionId, item]))
  const otherResumes = scheduled.filter(({ kind, sessionId, state }) => kind === 'resume' && (
    state === 'missed' || state === 'failed' || (state === 'pending' && !openTitles.has(sessionId))
  ))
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
              // La reprise n'existe que si le quota est épuisé et son renouvellement annoncé : sinon pas de bouton muet.
              if (!armed && exhaustedUntil(entry) === null) return null
              return armed ? (
                <button key={terminalId} type="button" onClick={() => onCancel(armed.id)}>
                  Annuler la reprise de {info.title} ({formatTime(armed.runAt)})
                </button>
              ) : (
                <button key={terminalId} type="button"
                  onClick={() => onArm(info.sessionId)}>
                  Reprendre {info.title} à l’heure annoncée
                </button>
              )
            })}
          </li>
        ))}
      </ul>
      {otherResumes.length > 0 && (
        <ul aria-label="Reprises programmées">
          {otherResumes.map((item) => {
            const title = openTitles.get(item.sessionId) ?? 'Session fermée'
            return (
              <li key={item.id} className="automation-item" role={item.state === 'pending' ? undefined : 'alert'}>
                <strong>{scheduledStateLabel[item.state]}</strong>
                <span>Reprise · {title} · {formatTime(item.runAt)}</span>
                {item.detail && <em>{item.detail}</em>}
                {item.state === 'pending' && <button type="button" onClick={() => onCancel(item.id)}>Annuler la reprise de {title} ({formatTime(item.runAt)})</button>}
              </li>
            )
          })}
        </ul>
      )}
      <button type="button" onClick={onRefresh}><RefreshCw aria-hidden="true" size={iconSize.small} /> Actualiser</button>
    </section>
  )
}

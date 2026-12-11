import { X } from 'lucide-react'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { ScheduledPrompt } from '../../../shared/schedule'
import { registerCommand } from '../palette/commands'
import { iconSize } from '../shell/icon-size'
import { agentStore } from './agent-store'
import { durationLabel, executionLabel, formatTime, isRunning } from './automation-format'
import { useAutomation } from './use-automation'
import './automation.css'

export const historyTitle = 'Historique des automatisations'
export const historyCommand = 'agents.schedule-history'
const kindLabel: Record<ScheduledPrompt['kind'], string> = { prompt: 'Prompt', resume: 'Reprise' }

type TableProps = {
  scheduled: ScheduledPrompt[]
  titles: ReadonlyMap<string, string>
  onCancel: (id: number) => void
  onInterrupt: (id: number) => void
}

function endCell({ startedAt, endedAt }: ScheduledPrompt) {
  if (endedAt === null) return '—'
  return startedAt === null ? formatTime(endedAt) : `${formatTime(endedAt)} (${durationLabel(startedAt, endedAt)})`
}

function action(item: ScheduledPrompt, { onCancel, onInterrupt }: Pick<TableProps, 'onCancel' | 'onInterrupt'>) {
  if (item.state === 'pending') return <button type="button" onClick={() => onCancel(item.id)}>Annuler</button>
  if (isRunning(item)) return <button type="button" onClick={() => onInterrupt(item.id)}>Interrompre</button>
  return null
}

// shortcut: montre les envois en attente et les 50 derniers terminés (plafond de `schedule:list`), à paginer si l'historique doit remonter plus loin.
export function ScheduleHistoryTable({ scheduled, titles, onCancel, onInterrupt }: TableProps) {
  if (scheduled.length === 0) return <p className="home-empty">Aucune exécution programmée.</p>
  return (
    <table className="schedule-history-table">
      <thead>
        <tr><th>État</th><th>Type</th><th>Agent</th><th>Prompt</th><th>Prévu</th><th>Début</th><th>Fin</th><th>Action</th></tr>
      </thead>
      <tbody>
        {scheduled.map((item) => (
          <tr key={item.id} data-result={item.result ?? item.state}>
            <td><strong>{executionLabel(item)}</strong></td>
            <td>{kindLabel[item.kind]}</td>
            <td>{titles.get(item.sessionId) ?? 'Session fermée'}</td>
            <td>{item.prompt}{item.detail && <em>{item.detail}</em>}</td>
            <td>{formatTime(item.runAt)}</td>
            <td>{item.startedAt === null ? '—' : formatTime(item.startedAt)}</td>
            <td>{endCell(item)}</td>
            <td>{action(item, { onCancel, onInterrupt })}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function ScheduleHistory() {
  const dialog = useRef<HTMLDialogElement>(null)
  const automation = useAutomation()
  useSyncExternalStore(agentStore.subscribe, agentStore.version)
  useEffect(() => registerCommand({ id: historyCommand, title: historyTitle, run: () => dialog.current?.showModal() }), [])
  const titles = new Map(agentStore.openPanes().map(([, info]) => [info.sessionId, info.title]))
  return (
    <dialog ref={dialog} className="schedule-history" aria-label={historyTitle}>
      <h2>{historyTitle}</h2>
      {automation.error && <p role="alert">{automation.error}</p>}
      <ScheduleHistoryTable scheduled={automation.scheduled} titles={titles} onCancel={(id) => void automation.cancel(id)}
        onInterrupt={(id) => void automation.interrupt(id)} />
      <button type="button" onClick={() => dialog.current?.close()}><X size={iconSize.small} aria-hidden="true" /> Fermer</button>
    </dialog>
  )
}

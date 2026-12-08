import { awayCountsLabel, awayKindLabel } from './automation-format'
import { useAwaySummary } from './use-automation'
import './automation.css'

export function AwaySummaryCard() {
  const { summary, dismiss } = useAwaySummary()
  if (!summary) return null
  const { counts, items } = summary
  return (
    <aside className="away-summary shell-tile" role="status" aria-label="Pendant votre absence">
      <h3>Pendant votre absence</h3>
      <p>{awayCountsLabel(counts)}</p>
      <ul>
        {items.map(({ id, at, kind, subject }) => (
          <li key={id}>
            <strong>{awayKindLabel[kind]}</strong> {subject}
            <time dateTime={new Date(at).toISOString()}> {new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</time>
          </li>
        ))}
      </ul>
      <button type="button" onClick={dismiss}>Fermer</button>
    </aside>
  )
}

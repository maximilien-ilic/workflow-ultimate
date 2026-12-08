import { useEffect, useRef } from 'react'
import type { EveningReview, MorningBriefing } from '../../../shared/briefing'
import { awayCountsLabel } from './automation-format'
import './briefing.css'

function List({ lines, empty }: { lines: string[]; empty: string }) {
  return lines.length > 0 ? <ul>{lines.map((line, index) => <li key={index}>{line}</li>)}</ul> : <p>{empty}</p>
}

export function MorningBriefingCard({ briefing, onAcknowledge }: { briefing: MorningBriefing; onAcknowledge: () => void }) {
  const { due, away, boss, bossError, proposedQuests } = briefing
  if (!due || (away.items.length === 0 && !boss && !bossError && proposedQuests.length === 0)) return null
  return (
    <section className="briefing shell-tile" aria-labelledby="briefing-morning">
      <h3 id="briefing-morning">Briefing du matin</h3>
      <p>{away.items.length > 0 ? `Depuis votre dernier briefing : ${awayCountsLabel(away.counts)}.` : 'Les agents n’ont rien signalé depuis votre dernier briefing.'}</p>
      <h4>Boss</h4>
      {boss ? (
        <p>
          {boss.title} : {boss.closed} sur {boss.total} tickets fermés
          {boss.total > 0 && <progress value={boss.closed} max={boss.total} aria-label={`Progression du boss ${boss.title}`} />}
        </p>
      ) : <p>{bossError ? `Boss indisponible : ${bossError}` : 'Aucun jalon ouvert.'}</p>}
      <h4>Quêtes proposées</h4>
      {proposedQuests.length > 0 ? <ol>{proposedQuests.map(({ id, title }) => <li key={id}>{title}</li>)}</ol> : <p>Aucune tâche à faire.</p>}
      <button type="button" onClick={onAcknowledge}>Briefing lu</button>
    </section>
  )
}

export function EveningReviewCard({ review, onWrite, onClose }: { review: EveningReview; onWrite: () => void; onClose: () => void }) {
  const title = useRef<HTMLHeadingElement>(null)
  const { done, blocked, lever, target, note, noteError } = review
  // Au premier affichage et une fois le bilan écrit : le bouton d'écriture disparaît, le focus revient au titre.
  useEffect(() => title.current?.focus(), [note, noteError])
  return (
    <section className="briefing shell-tile" aria-labelledby="briefing-evening">
      <h3 id="briefing-evening" ref={title} tabIndex={-1}>Bilan du soir</h3>
      <h4>Fait</h4>
      <List lines={done} empty="Rien de terminé aujourd’hui." />
      <h4>Bloqué</h4>
      <List lines={blocked} empty="Rien ne bloque." />
      <h4>Levier de demain</h4>
      <p>{lever ?? 'Aucune tâche à faire.'}</p>
      {noteError && <p role="alert">Note du jour non écrite : {noteError}</p>}
      {!noteError && !target && <p role="status">Mémoire non configurée : bilan affiché seulement.</p>}
      {!noteError && note && <p role="status">Écrit dans {note}</p>}
      {!noteError && target && !note && (
        <>
          <p>Sera ajouté à {target}</p>
          <button type="button" onClick={onWrite}>Écrire dans la note du jour</button>
        </>
      )}
      <button type="button" onClick={onClose}>Fermer</button>
    </section>
  )
}

import type { MemoryNote } from '../../../shared/memory'

const colors: Record<string, string> = {
  index: 'accent',
  décision: 'blue',
  piège: 'warn',
  commande: 'ok',
  session: 'error',
}

export function NoteGraph({ notes, select }: { notes: MemoryNote[]; select: (id: string) => void }) {
  const points = notes.slice(0, 20).map((note, i, list) => {
    const angle = (2 * Math.PI * i) / list.length
    return { note, x: 160 + 105 * Math.cos(angle), y: 140 + 95 * Math.sin(angle) }
  })
  return (
    <svg viewBox="0 0 320 280" aria-label="Liens entre les notes" role="img">
      {points.flatMap(({ note, x, y }) =>
        points
          .filter((p) => note.links.some((link) => p.note.title === link || p.note.id === link + '.md'))
          .map((p) => (
            <line key={note.id + p.note.id} x1={x} y1={y} x2={p.x} y2={p.y} stroke="var(--line)" />
          )),
      )}
      {points.map(({ note, x, y }) => (
        <g key={note.id} onClick={() => select(note.id)}>
          <circle cx={x} cy={y} r={8} fill={'var(--' + (colors[note.type] ?? 'accent') + ')'} />
          <text x={x} y={y + 20} textAnchor="middle" fill="currentColor" fontSize="10">
            {note.title.slice(0, 18)}
          </text>
        </g>
      ))}
    </svg>
  )
}

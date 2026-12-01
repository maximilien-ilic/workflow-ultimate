import { useState, type FormEvent } from 'react'
import { bubbleKinds, maxBubbleLength, type AgentBubble } from '../../../shared/ipc'
import { Button, Input } from '../shell/design-primitives'
import type { useBubbles } from './use-bubbles'

const kindLabels: Record<AgentBubble['kind'], string> = {
  note: 'Note',
  rappel: 'Rappel',
  bravo: 'Bravo',
  pensée: 'Pensée',
}

export function BubbleEditor({
  sessionId,
  notes,
  bubbles,
}: {
  sessionId: string
  notes: readonly AgentBubble[]
  bubbles: ReturnType<typeof useBubbles>
}) {
  const [text, setText] = useState('')
  const [kind, setKind] = useState<AgentBubble['kind']>('note')

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!text.trim()) return
    bubbles.add({ sessionId, kind, text: text.trim() })
    setText('')
  }

  return (
    <div className="city-bubble-editor">
      <h3>Bulles</h3>
      <ul aria-label="Bulles de la session">
        {notes.map((note) => (
          <li key={note.id}>
            <span>
              {kindLabels[note.kind]} : {note.text}
            </span>
            <Button aria-label={`Retirer la bulle « ${note.text} »`} onClick={() => bubbles.remove(note.id)}>
              ×
            </Button>
          </li>
        ))}
      </ul>
      <form onSubmit={submit}>
        <Input
          aria-label="Texte de la bulle"
          maxLength={maxBubbleLength}
          placeholder="Ajouter une bulle"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <select aria-label="Type de bulle" value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
          {bubbleKinds.map((value) => (
            <option key={value} value={value}>
              {kindLabels[value]}
            </option>
          ))}
        </select>
        <Button type="submit">Ajouter</Button>
      </form>
    </div>
  )
}

import { useState, type SubmitEvent } from 'react'
import { bubbleKinds, maxBubbleLength, type AgentBubble } from '../../../shared/ipc'
import { Button, Input } from '../shell/design-primitives'
import type { useBubbles } from './use-bubbles'

const kindLabels: Record<AgentBubble['kind'], string> = {
  note: 'Note',
  rappel: 'Rappel',
  bravo: 'Bravo',
  pensée: 'Pensée',
}

type EditorState = {
  draft: Pick<AgentBubble, 'kind' | 'text'>
  status: 'idle' | 'saving' | 'failed'
}

const emptyEditor: EditorState = { draft: { text: '', kind: 'note' }, status: 'idle' }

export function BubbleEditor({
  sessionId,
  notes,
  bubbles,
}: {
  sessionId: string
  notes: readonly AgentBubble[]
  bubbles: ReturnType<typeof useBubbles>
}) {
  const [editors, setEditors] = useState<Record<string, EditorState>>({})
  const { draft, status } = editors[sessionId] ?? emptyEditor
  const { text, kind } = draft

  function updateEditor(update: (editor: EditorState) => EditorState) {
    setEditors((current) => ({ ...current, [sessionId]: update(current[sessionId] ?? emptyEditor) }))
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (status === 'saving' || !text.trim()) return
    updateEditor((editor) => ({ ...editor, status: 'saving' }))
    try {
      await bubbles.add({ sessionId, kind, text: text.trim() })
      updateEditor((editor) => ({
        draft: editor.draft === draft ? { ...draft, text: '' } : editor.draft,
        status: 'idle',
      }))
    } catch {
      updateEditor((editor) => ({ ...editor, status: 'failed' }))
    }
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
      <form onSubmit={(event) => void submit(event)}>
        <Input
          aria-label="Texte de la bulle"
          maxLength={maxBubbleLength}
          placeholder="Ajouter une bulle"
          value={text}
          onChange={(event) => {
            const text = event.target.value
            updateEditor((editor) => ({ ...editor, draft: { ...editor.draft, text } }))
          }}
        />
        <select aria-label="Type de bulle" value={kind} onChange={(event) => {
          const kind = event.target.value as AgentBubble['kind']
          updateEditor((editor) => ({ ...editor, draft: { ...editor.draft, kind } }))
        }}>
          {bubbleKinds.map((value) => (
            <option key={value} value={value}>
              {kindLabels[value]}
            </option>
          ))}
        </select>
        <Button type="submit" disabled={status === 'saving'}>Ajouter</Button>
      </form>
      {status === 'failed' && <p role="alert">Impossible d’enregistrer la bulle. Réessayez.</p>}
    </div>
  )
}

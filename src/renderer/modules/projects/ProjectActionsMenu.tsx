import { Ellipsis, Trash2, Unlink } from 'lucide-react'
import { useId, useRef } from 'react'
import { iconSize } from '../shell/icon-size'

type Action = (opener: HTMLButtonElement) => void

export function ProjectActionsMenu({ name, busy, onRemove, onDeleteWorktree }: {
  name: string
  busy: boolean
  onRemove: Action
  onDeleteWorktree?: Action
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  function choose(action: Action) {
    const opener = trigger.current
    if (!opener) return
    menu.current?.hidePopover()
    opener.focus()
    action(opener)
  }

  return (
    <>
      <button ref={trigger} type="button" className="project-icon" disabled={busy}
        aria-label={`Plus d’actions pour ${name}`} title="Plus d’actions" popoverTarget={id}>
        <Ellipsis size={iconSize.medium} aria-hidden="true" />
      </button>
      <div className="project-menu" popover="auto" ref={menu} id={id}>
        {onDeleteWorktree && <button type="button" className="project-menu-danger" onClick={() => choose(onDeleteWorktree)}>
          <Trash2 size={iconSize.small} aria-hidden="true" /> Supprimer le worktree
        </button>}
        <button type="button" onClick={() => choose(onRemove)}>
          <Unlink size={iconSize.small} aria-hidden="true" /> Retirer {name}
        </button>
      </div>
    </>
  )
}

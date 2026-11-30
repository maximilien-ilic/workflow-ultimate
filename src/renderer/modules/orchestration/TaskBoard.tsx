import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { taskStatuses, type IpcResponse, type Task, type TaskQueue, type TaskStatus } from '../../../shared/ipc'
import { registerCommand } from '../palette/commands'
import { TaskDispatchForm, type SendTask } from './TaskDispatchForm'
import { TaskQueuePanel } from './TaskQueuePanel'
import './task-board.css'

type Draft = Pick<Task, 'title' | 'body'>
type SaveDraft = (draft: Draft) => Promise<boolean>
type Direction = -1 | 1
type MoveFocus = { id: number; status: TaskStatus; direction: Direction; from: HTMLButtonElement }

const columnTitles: Record<TaskStatus, string> = {
  todo: 'À faire',
  doing: 'En cours',
  review: 'En revue',
  done: 'Fini',
}

const neighbour = (status: TaskStatus, direction: Direction): TaskStatus | undefined =>
  taskStatuses[taskStatuses.indexOf(status) + direction]

function TaskForm({ task, onSave, onClose }: { task?: Task; onSave: SaveDraft; onClose?: (restoreFocus: boolean) => void }) {
  const [title, setTitle] = useState(task?.title ?? '')
  const [body, setBody] = useState(task?.body ?? '')
  const [saving, setSaving] = useState(false)
  const submitting = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    // Le ref bloque aussi deux soumissions avant le prochain rendu.
    if (submitting.current) return
    submitting.current = true
    setSaving(true)
    try {
      if (await onSave({ title, body })) {
        if (onClose) onClose(form.contains(document.activeElement))
        else setTitle('')
      }
    } finally {
      submitting.current = false
      setSaving(false)
    }
  }

  function cancel() {
    if (!submitting.current) onClose?.(true)
  }

  return (
    <form onSubmit={submit}>
      <input data-task-focus={task?.id} aria-label={task ? 'Titre de la tâche' : 'Nouvelle tâche'} value={title}
        onChange={(e) => setTitle(e.target.value)} autoFocus={Boolean(task)} readOnly={saving} required />
      {task && <textarea aria-label="Description de la tâche" value={body} onChange={(e) => setBody(e.target.value)} readOnly={saving} />}
      <button type="submit" aria-disabled={saving}>{task ? 'Enregistrer' : 'Ajouter'}</button>
      {onClose && <button type="button" aria-disabled={saving} onClick={cancel}>Annuler</button>}
    </form>
  )
}

type CardProps = { task: Task; onMove: (direction: Direction, button: HTMLButtonElement) => void; onSave: SaveDraft; onSend: SendTask; queued: boolean }

function TaskCard({ task, onMove, onSave, onSend, queued }: CardProps) {
  const [editing, setEditing] = useState(false)
  const [editorCloseFocus, setEditorCloseFocus] = useState<boolean | null>(null)
  const closeEditor = (restoreFocus: boolean) => {
    setEditing(false)
    setEditorCloseFocus(restoreFocus)
  }
  if (editing)
    return <TaskForm task={task} onClose={closeEditor} onSave={onSave} />
  const moveButton = (direction: Direction) => {
    const target = neighbour(task.status, direction)
    if (!target) return null
    return (
      <button type="button" data-task-move={direction} onClick={(event) => onMove(direction, event.currentTarget)}
        aria-label={`Déplacer « ${task.title} » vers ${columnTitles[target]}`}>
        {direction < 0 ? '←' : '→'}
      </button>
    )
  }
  return (
    <li>
      {task.issueNumber && <span>#{task.issueNumber} </span>}
      <strong>{task.title}</strong>
      {task.body && <p>{task.body}</p>}
      {moveButton(-1)}
      <button type="button" data-task-focus={task.id} autoFocus={editorCloseFocus === true} onClick={() => setEditing(true)} aria-label={`Éditer « ${task.title} »`}>Éditer</button>
      {moveButton(1)}
      {task.status === 'todo' && !queued && <TaskDispatchForm send={onSend} />}
    </li>
  )
}

// Tableau de tâches du projet sélectionné (Ctrl+Shift+K). Le parent le recrée à chaque changement de projet.
type TaskFocus = { projectId: string; id: number }

export function TaskBoard({ projectId, focusRequest, onClose }: {
  projectId: string | undefined
  focusRequest?: TaskFocus | null
  onClose?: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const focused = useRef<TaskFocus>(null)
  const [tasks, setTasks] = useState<Task[]>([])
  const [queue, setQueue] = useState<TaskQueue | null>(null)
  const [error, setError] = useState('')
  const [dispatchFailures, setDispatchFailures] = useState<IpcResponse<'tasks:dispatchFailures'>>([])
  const moveFocus = useRef<MoveFocus>(null)

  const importPending = useRef(false)
  const [importing, setImporting] = useState(false)

  const apply = useCallback(async (request: Promise<Task[]>) => {
    setError('')
    try {
      setTasks(await request)
      return true
    } catch (reason) {
      setError(String(reason))
      return false
    }
  }, [])
  const importIssues = useCallback((id: string) => {
    if (importPending.current) return
    importPending.current = true
    setImporting(true)
    void apply(window.wu.invoke('tasks:importIssues', { projectId: id })).finally(() => {
      importPending.current = false
      setImporting(false)
    })
  }, [apply])

  const updateQueue = useCallback((request: Promise<TaskQueue>) => {
    void request.then(setQueue, (reason: unknown) => setError(String(reason)))
  }, [])

  const refreshFailures = useCallback((projectId: string) => {
    void window.wu.invoke('tasks:dispatchFailures', { projectId })
      .then(setDispatchFailures, (reason: unknown) => setError(String(reason)))
  }, [])

  useEffect(() => window.wu.onTasksChanged((change) => {
    setQueue(change.queue)
    if (!projectId || change.projectId !== projectId || !dialog.current?.open) return
    refreshFailures(projectId)
    void window.wu.invoke('tasks:list', { projectId }).then(setTasks, (reason: unknown) => setError(String(reason)))
  }), [projectId, refreshFailures])

  const showBoard = useCallback((load: (id: string) => void) => {
    if (!dialog.current?.open) dialog.current?.showModal()
    updateQueue(window.wu.invoke('tasks:queue', {}))
    if (projectId) {
      refreshFailures(projectId)
      load(projectId)
    }
  }, [projectId, refreshFailures, updateQueue])
  const loadBoard = useCallback((id: string) => void apply(window.wu.invoke('tasks:list', { projectId: id })), [apply])

  useEffect(() => {
    if (!focusRequest || focusRequest.projectId !== projectId) return
    const frame = requestAnimationFrame(() => showBoard(loadBoard))
    return () => cancelAnimationFrame(frame)
  }, [focusRequest, loadBoard, projectId, showBoard])

  useLayoutEffect(() => {
    if (!focusRequest || focused.current === focusRequest || !dialog.current?.open) return
    const target = dialog.current.querySelector<HTMLElement>(`[data-task-focus="${focusRequest.id}"]`)
    if (!target) return
    target.focus()
    focused.current = focusRequest
  }, [focusRequest, tasks])

  useEffect(() => {
    const removeBoard = registerCommand({
      id: 'orchestration.tasks',
      title: 'Tableau de tâches',
      keybinding: 'Ctrl+Shift+K',
      run: () => showBoard(loadBoard),
    })
    const removeImport = registerCommand({
      id: 'orchestration.import-issues',
      title: 'Importer les issues GitHub',
      run: () => showBoard(importIssues),
    })
    return () => {
      removeBoard()
      removeImport()
    }
  }, [importIssues, loadBoard, showBoard])

  useLayoutEffect(() => {
    const move = moveFocus.current
    if (!move || !tasks.some(({ id, status }) => id === move.id && status === move.status)) return
    moveFocus.current = null
    const board = dialog.current
    // Le bouton d’origine vient de disparaître. Un autre contrôle focalisé garde la main.
    if (!board?.open || move.from.isConnected || document.activeElement !== document.body) return
    const edit = board.querySelector<HTMLButtonElement>(`button[data-task-focus="${move.id}"]`)
    const next = edit?.closest('li')?.querySelector<HTMLButtonElement>(`[data-task-move="${move.direction}"]`)
    const target = next ?? edit
    target?.focus()
  }, [tasks])

  const move = (task: Task, direction: Direction, from: HTMLButtonElement) => {
    const status = neighbour(task.status, direction)
    if (!projectId || !status) return
    const focus = document.activeElement === from ? { id: task.id, status, direction, from } : null
    moveFocus.current = focus
    void apply(window.wu.invoke('tasks:move', { projectId, id: task.id, status })).then((saved) => {
      if (!saved && moveFocus.current === focus) moveFocus.current = null
    })
  }

  return (
    <dialog ref={dialog} aria-label="Tableau de tâches" onClose={() => {
      moveFocus.current = null
      onClose?.()
    }}>
      <h2>Tâches</h2>
      {!projectId && <p>Aucun projet sélectionné.</p>}
      {projectId && <TaskForm onSave={(draft) => apply(window.wu.invoke('tasks:create', { projectId, ...draft }))} />}
      {projectId && (
        <button type="button" onClick={() => importIssues(projectId)} disabled={importing}>
          Importer les issues GitHub
        </button>
      )}
      <p role="status">{importing ? 'Import des issues…' : ''}</p>
      {error && <p role="alert">{error}</p>}
      {dispatchFailures.length > 0 && <div role="alert">
        <ul aria-label="Échecs d’envoi">
          {dispatchFailures.map(({ id, message }) => <li key={id}>{message}</li>)}
        </ul>
      </div>}
      {projectId && <div className="task-board-columns">{taskStatuses.map((status) => (
        <section key={status} aria-label={columnTitles[status]}>
          <h3>{columnTitles[status]}</h3>
          <ul>
            {tasks.filter((task) => task.status === status).map((task) => (
              <TaskCard key={task.id} task={task}
                queued={queue?.pending.some(({ id }) => id === task.id) ?? false} onMove={(direction, button) => move(task, direction, button)}
                onSend={(agent) => apply(window.wu.invoke('tasks:dispatch', { projectId, id: task.id, agent }))}
                onSave={(draft) => apply(window.wu.invoke('tasks:update', { projectId, id: task.id, ...draft }))} />
            ))}
          </ul>
        </section>
      ))}</div>}
      {queue && <TaskQueuePanel queue={queue} update={updateQueue} />}
      <button type="button" onClick={() => dialog.current?.close()}>Fermer</button>
    </dialog>
  )
}

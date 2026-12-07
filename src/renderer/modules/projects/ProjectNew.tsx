import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ipcMessage } from './ipc-message'
import type { Workspace } from './workspace'

type Props = { open: boolean; setOpen: (open: boolean) => void } & Pick<Workspace, 'select' | 'refresh'>

// Le dépôt qui contient déjà le dossier parent : on le signale avant de créer un dépôt imbriqué.
// shortcut: un parent absent dans un dépôt n'est détecté que par le main (message d'erreur), à revoir si cela gêne.
async function enclosingRepo(parent: string): Promise<string | null> {
  const inspection = await window.wu.invoke('projects:inspectFolder', { path: parent }).catch(() => null)
  return inspection?.repoRoot ?? null
}

// Le formulaire n'est monté que dialogue ouvert : chaque ouverture repart d'un état neuf, sans remise à zéro
// après l'affichage (la fenêtre ne montre jamais le nom ni l'erreur de la fois précédente).
export function ProjectNew({ open, setOpen, select, refresh }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const element = dialog.current
    if (open && element && !element.open) element.showModal()
  }, [open])

  // Échap et « Annuler » sont ignorés pendant une création ; la fin d'une création ferme sans cette garde.
  const busy = useRef(false)
  function close() {
    dialog.current?.close()
    setOpen(false)
  }
  const cancel = () => {
    if (!busy.current) close()
  }

  return (
    <dialog ref={dialog} aria-label="Nouveau projet" onCancel={(event) => { event.preventDefault(); cancel() }}>
      <h2>Nouveau projet</h2>
      {open && <NewProjectForm close={close} cancel={cancel} onBusy={(value) => { busy.current = value }}
        select={select} refresh={refresh} />}
    </dialog>
  )
}

type FormProps = { close: () => void; cancel: () => void; onBusy: (busy: boolean) => void } & Pick<Workspace, 'select' | 'refresh'>

function NewProjectForm({ close, cancel, onBusy, select, refresh }: FormProps) {
  const [parent, setParent] = useState('')
  const [name, setName] = useState('')
  const [template, setTemplate] = useState(true)
  const [nestedIn, setNestedIn] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    void window.wu.invoke('projects:newDefaults', {}).then(({ parent: folder }) => { if (active) setParent(folder) }, () => {})
    return () => { active = false }
  }, [])

  const markBusy = (value: boolean) => {
    onBusy(value)
    setBusy(value)
  }

  async function finish(action: () => Promise<{ path: string }>) {
    markBusy(true)
    setError('')
    try {
      const project = await action()
      onBusy(false)
      close()
      await refresh()
      select(project.path)
    } catch (cause) {
      setError(ipcMessage(cause))
    } finally {
      markBusy(false)
    }
  }

  const create = (allowNested: boolean) =>
    finish(() => window.wu.invoke('projects:create', { parent, name, template, allowNested }))

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    markBusy(true)
    const repoRoot = await enclosingRepo(parent)
    markBusy(false)
    setNestedIn(repoRoot)
    if (!repoRoot) await create(false)
  }

  async function browse() {
    const chosen = await window.wu.invoke('projects:pickFolder', {}).catch(() => null)
    if (chosen) {
      setParent(chosen)
      setNestedIn(null)
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <p>
        <label>
          Dossier parent{' '}
          <input name="parent" value={parent} required maxLength={4096}
            onChange={(event) => { setParent(event.target.value); setNestedIn(null) }} />
        </label>{' '}
        <button type="button" disabled={busy} onClick={() => void browse()}>Parcourir…</button>
      </p>
      <p>
        <label>
          Nom du projet{' '}
          <input name="name" value={name} required autoFocus maxLength={100} onChange={(event) => setName(event.target.value)} />
        </label>
      </p>
      <p>
        <label>
          <input type="checkbox" checked={template} onChange={(event) => setTemplate(event.target.checked)} />{' '}
          Ajouter le gabarit minimal (AGENTS.md, CLAUDE.md, docs/SPEC.md)
        </label>
      </p>
      <p>L’application crée le dossier, lance « git init » (branche main) et ajoute le projet. Rien n’est commité.</p>
      {error && <p role="alert">{error}</p>}
      {nestedIn && (
        <div role="alert">
          <p>Le dossier parent se trouve dans le dépôt {nestedIn}.</p>
          <button type="button" disabled={busy}
            onClick={() => void finish(() => window.wu.invoke('projects:add', { path: nestedIn }))}>
            Ajouter le dépôt parent
          </button>{' '}
          <button type="button" disabled={busy} onClick={() => void create(true)}>Créer quand même ici</button>
        </div>
      )}
      <button type="submit" disabled={busy}>Créer le projet</button>{' '}
      <button type="button" disabled={busy} onClick={cancel}>Annuler</button>
    </form>
  )
}

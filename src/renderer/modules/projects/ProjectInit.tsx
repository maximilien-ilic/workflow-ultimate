import { useEffect, useRef, useState } from 'react'
import type { InitOffer } from './use-project-picker'
import { ipcMessage } from './ipc-message'
import type { Workspace } from './workspace'

type Props = { offer: InitOffer | undefined; dismiss: () => void } & Pick<Workspace, 'select' | 'refresh'>

// Le composant est remonté pour chaque dossier proposé (clé = chemin) : l'erreur d'un dossier ne passe pas au suivant.
// Propose, jamais n'impose : git init (branche main) n'est lancé qu'au clic, et rien n'est commité.
export function ProjectInit({ offer, dismiss, select, refresh }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const path = offer?.path

  useEffect(() => {
    const element = dialog.current
    if (path && element && !element.open) element.showModal()
  }, [path])

  async function finish(action: () => Promise<{ path: string }>) {
    setBusy(true)
    setError('')
    try {
      const project = await action()
      dialog.current?.close()
      dismiss()
      await refresh()
      select(project.path)
    } catch (cause) {
      setError(ipcMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  function close() {
    if (busy) return
    dialog.current?.close()
    dismiss()
  }

  if (!offer) return <dialog ref={dialog} aria-label="Initialiser un dépôt Git" />
  const { repoRoot } = offer
  const initialize = (allowNested: boolean) =>
    finish(() => window.wu.invoke('projects:init', { path: offer.path, allowNested }))
  return (
    <dialog ref={dialog} aria-label="Initialiser un dépôt Git" onCancel={(event) => { event.preventDefault(); close() }}>
      <h2>Ce dossier n’est pas un dépôt Git</h2>
      <p>{offer.path}</p>
      {repoRoot ? (
        <p>Il se trouve dans le dépôt {repoRoot}. Vous pouvez ajouter ce dépôt, ou créer ici un dépôt imbriqué.</p>
      ) : (
        <p>L’application peut lancer « git init » (branche main) ici puis ajouter le projet. Rien n’est commité.</p>
      )}
      {error && <p role="alert">{error}</p>}
      {repoRoot && (
        <button type="button" autoFocus disabled={busy}
          onClick={() => void finish(() => window.wu.invoke('projects:add', { path: repoRoot }))}>
          Ajouter le dépôt parent
        </button>
      )}
      <button type="button" autoFocus={!repoRoot} disabled={busy} onClick={() => void initialize(Boolean(repoRoot))}>
        {repoRoot ? 'Initialiser quand même ici' : 'Initialiser un dépôt Git ici'}
      </button>
      <button type="button" disabled={busy} onClick={close}>Annuler</button>
    </dialog>
  )
}

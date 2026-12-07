import { useEffect, useId, useRef, useState } from 'react'
import type { Project, ProjectAuditItem, StructureCheckId } from '../../../shared/ipc'
import { registerCommand } from '../palette/commands'
import { ipcMessage } from './ipc-message'
import { ProjectRestructure } from './ProjectRestructure'
import type { Workspace } from './workspace'

const NO_PROJECT = 'Sélectionnez d’abord un projet.'

// Le bilan ne fait que lire le dépôt. Chaque « Corriger » crée une branche à relire, à la demande.
export function ProjectAudit({ project, select, refresh }: { project: Project | undefined } & Pick<Workspace, 'select' | 'refresh'>) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [items, setItems] = useState<ProjectAuditItem[]>([])
  const [fixed, setFixed] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [restructuring, setRestructuring] = useState(false)
  const projectId = project?.id

  useEffect(() => registerCommand({
    id: 'projects.audit',
    title: 'Bilan de structure du projet',
    run() {
      const element = dialog.current
      if (!element || element.open) return
      setItems([])
      setFixed({})
      setError(projectId ? '' : NO_PROJECT)
      element.showModal()
      if (!projectId) return
      setBusy(true)
      window.wu.invoke('projects:structureAudit', { projectId }).then(setItems, (cause: unknown) => setError(ipcMessage(cause)))
        .finally(() => setBusy(false))
    },
  }), [projectId])

  async function fix(id: StructureCheckId, files: string[]) {
    if (!projectId) return
    setBusy(true)
    setError('')
    try {
      const result = await window.wu.invoke('projects:structureFix', { projectId, id, files })
      setFixed((previous) => ({ ...previous, [id]: result.branch }))
      await refresh()
      select(result.worktreePath)
    } catch (cause) {
      setError(ipcMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  // Le bilan se ferme : le panneau de restructuration prend le relais.
  function restructure() {
    dialog.current?.close()
    setRestructuring(true)
  }

  return (
    <>
      <dialog ref={dialog} aria-labelledby={title} onCancel={(event) => busy && event.preventDefault()}>
        <h2 id={title}>Bilan de structure {project?.name}</h2>
        {error && <p role="alert">{error}</p>}
        {busy && items.length === 0 && <p role="status">Analyse du projet…</p>}
        <ul aria-label="Points vérifiés">
          {items.map((item) => (
            <li key={item.id}>
              <strong>{item.ok ? 'OK' : 'À faire'}</strong> {item.label}
              <br />
              <small>{item.detail}</small>
              {!item.ok && item.files.length > 0 && !fixed[item.id] && (
                <button type="button" disabled={busy} onClick={() => void fix(item.id, item.files)}
                  aria-label={`Corriger : ${item.label}`}>
                  Corriger
                </button>
              )}
              {fixed[item.id] && <p role="status">Branche {fixed[item.id]} créée : relisez-la, puis ouvrez la PR depuis le panneau de droite.</p>}
            </li>
          ))}
        </ul>
        <button type="button" onClick={restructure} disabled={busy || !projectId}>Restructurer avec un agent</button>{' '}
        <button type="button" onClick={() => dialog.current?.close()} disabled={busy}>Fermer</button>
      </dialog>
      <ProjectRestructure project={project} open={restructuring} onClose={() => setRestructuring(false)} select={select} refresh={refresh} />
    </>
  )
}

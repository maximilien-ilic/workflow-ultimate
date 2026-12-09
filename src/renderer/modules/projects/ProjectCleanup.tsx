import { useEffect, useId, useRef, useState } from 'react'
import type { CleanupCandidate, CleanupReport, Project } from '../../../shared/ipc'
import { registerCommand } from '../palette/commands'
import { ipcMessage } from './ipc-message'
import type { Workspace } from './workspace'

const NO_PROJECT = 'Sélectionnez d’abord un projet.'
const DEFAULT_INACTIVE_DAYS = 30
const REASON_LABEL = { merged: 'fusionné', inactive: 'inactif' }

// L'aperçu ne fait que lire. Rien n'est supprimé avant « Supprimer » ; un worktree avec des changements non commités n'est jamais sélectionnable.
export function ProjectCleanup({ project, refresh }: { project: Project | undefined } & Pick<Workspace, 'refresh'>) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [merged, setMerged] = useState(true)
  const [inactive, setInactive] = useState(false)
  const [days, setDays] = useState(DEFAULT_INACTIVE_DAYS)
  const [candidates, setCandidates] = useState<CleanupCandidate[] | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [report, setReport] = useState<CleanupReport | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const projectId = project?.id
  const rules = { merged, inactiveDays: inactive ? days : null }

  useEffect(() => registerCommand({
    id: 'projects.cleanup',
    title: 'Nettoyer les workspaces du projet',
    run() {
      const element = dialog.current
      if (!element || element.open) return
      setCandidates(null)
      setReport(null)
      setError(projectId ? '' : NO_PROJECT)
      element.showModal()
    },
  }), [projectId])

  async function run<T>(task: () => Promise<T>, done: (value: T) => void) {
    setBusy(true)
    setError('')
    try {
      done(await task())
    } catch (cause) {
      setError(ipcMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  const preview = () => projectId && run(() => window.wu.invoke('worktrees:cleanupPreview', { projectId, ...rules }), (found) => {
    setReport(null)
    setCandidates(found)
    setSelected(found.filter((candidate) => candidate.dirtyFiles === 0).map((candidate) => candidate.path))
  })

  const remove = () => projectId && run(async () => {
    const result = await window.wu.invoke('worktrees:cleanupRun', { projectId, ...rules, paths: selected })
    await refresh()
    return result
  }, (result) => {
    setReport(result)
    setCandidates(null)
  })

  const toggle = (path: string) => setSelected((previous) =>
    previous.includes(path) ? previous.filter((other) => other !== path) : [...previous, path])

  return (
    <dialog ref={dialog} aria-labelledby={title} onCancel={(event) => busy && event.preventDefault()}>
      <h2 id={title}>Nettoyer les workspaces {project?.name}</h2>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy || !projectId}>
        <legend>Règles</legend>
        <label><input type="checkbox" checked={merged} onChange={(event) => setMerged(event.target.checked)} /> Branche fusionnée dans la branche de base</label>
        <br />
        <label><input type="checkbox" checked={inactive} onChange={(event) => setInactive(event.target.checked)} /> Inactif depuis plus de </label>
        <input type="number" min={1} max={3650} value={days} aria-label="Jours d’inactivité" disabled={!inactive}
          onChange={(event) => setDays(Number(event.target.value))} /> jours
        <br />
        <button type="button" onClick={() => void preview()} disabled={!merged && !inactive}>Aperçu</button>
      </fieldset>
      {candidates?.length === 0 && <p role="status">Aucun worktree à nettoyer.</p>}
      {candidates && candidates.length > 0 && (
        <>
          <ul aria-label="Worktrees à supprimer">
            {candidates.map((candidate) => (
              <li key={candidate.path}>
                <label>
                  <input type="checkbox" disabled={busy || candidate.dirtyFiles > 0} checked={selected.includes(candidate.path)}
                    onChange={() => toggle(candidate.path)} /> {candidate.branch}
                </label>{' '}
                <small>{candidate.reasons.map((reason) => REASON_LABEL[reason]).join(', ')} · {candidate.path}</small>
                {candidate.dirtyFiles > 0 && <small> · {candidate.dirtyFiles} fichier(s) non commité(s) : conservé</small>}
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => void remove()} disabled={busy || selected.length === 0}>
            Supprimer {selected.length} worktree(s)
          </button>
        </>
      )}
      {report && (
        <section aria-label="Rapport">
          <p role="status">{report.removed.length} worktree(s) supprimé(s), {report.skipped.length} conservé(s). Les branches sont gardées.</p>
          <ul>
            {report.skipped.map((entry) => <li key={entry.path}>{entry.path} : {entry.reason}</li>)}
          </ul>
        </section>
      )}
      <button type="button" onClick={() => dialog.current?.close()} disabled={busy}>Fermer</button>
    </dialog>
  )
}

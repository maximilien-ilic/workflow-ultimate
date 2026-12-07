import { useEffect, useId, useRef, useState } from 'react'
import { agentLabel } from '../../../shared/agent-label'
import type { MigrationRow, Project, RestructureResult } from '../../../shared/ipc'
import { ipcMessage } from './ipc-message'
import type { Workspace } from './workspace'

type Agent = keyof typeof agentLabel
const OUTSIDE_NOTE = 'Les consommateurs hors du dépôt (autres dépôts, tâches planifiées, configurations d’agent) ne sont pas connus : vérifiez-les avant de cocher.'

type Props = { project: Project | undefined; open: boolean; onClose: () => void } & Pick<Workspace, 'select' | 'refresh'>

// L'agent propose en lecture seule ; rien n'est écrit tant qu'une ligne n'est pas cochée et « Appliquer » cliqué.
export function ProjectRestructure({ project, open, onClose, select, refresh }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [agent, setAgent] = useState<Agent>('claude-code')
  const [rows, setRows] = useState<MigrationRow[]>([])
  const [planId, setPlanId] = useState('')
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [result, setResult] = useState<RestructureResult | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const projectId = project?.id

  useEffect(() => {
    const element = dialog.current
    if (!open || !element || element.open) return
    setRows([])
    setChecked(new Set())
    setResult(null)
    setError('')
    element.showModal()
  }, [open])

  async function analyse() {
    if (!projectId) return
    setBusy('L’agent analyse le projet en lecture seule…')
    setError('')
    try {
      const plan = await window.wu.invoke('projects:restructurePlan', { projectId, agent })
      setRows(plan.rows)
      setPlanId(plan.planId)
      setChecked(new Set())
    } catch (cause) {
      setError(ipcMessage(cause))
    } finally {
      setBusy('')
    }
  }

  async function apply() {
    if (!projectId) return
    setBusy('Application des lignes cochées sur une branche dédiée…')
    setError('')
    try {
      const applied = await window.wu.invoke('projects:restructureApply', { projectId, planId, indexes: rows.flatMap((row, index) => (checked.has(row.oldPath) ? [index] : [])) })
      setResult(applied)
      await refresh()
      select(applied.worktreePath)
    } catch (cause) {
      setError(ipcMessage(cause))
    } finally {
      setBusy('')
    }
  }

  const toggle = (oldPath: string) => setChecked((previous) => {
    const next = new Set(previous)
    if (!next.delete(oldPath)) next.add(oldPath)
    return next
  })

  return (
    <dialog ref={dialog} aria-labelledby={title} onClose={onClose} onCancel={(event) => busy && event.preventDefault()}>
      <h2 id={title}>Restructurer {project?.name} avec un agent (ICM)</h2>
      <p>L’agent lit le projet sans rien modifier et propose une carte de migration. Rien n’est supprimé : les fichiers morts vont dans <code>_archive/</code>.</p>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">{busy}</p>}
      {/* Une carte refusée (expirée, base modifiée) reste affichée : l'erreur ouvre aussi la relance de l'analyse. */}
      {(rows.length === 0 || error) && !result && (
        <p>
          <label>
            Agent{' '}
            <select value={agent} disabled={!!busy} onChange={(event) => setAgent(event.target.value === 'codex' ? 'codex' : 'claude-code')}>
              <option value="claude-code">{agentLabel['claude-code']}</option>
              <option value="codex">{agentLabel.codex}</option>
            </select>
          </label>{' '}
          <button type="button" disabled={!!busy || !projectId} onClick={() => void analyse()}>
            {rows.length ? 'Relancer l’analyse' : 'Analyser avec l’agent'}
          </button>
        </p>
      )}
      {rows.length > 0 && !result && (
        <>
          <p><small>{OUTSIDE_NOTE}</small></p>
          <ul aria-label="Carte de migration">
            {rows.map((row) => (
              <li key={row.oldPath}>
                <label>
                  <input type="checkbox" checked={checked.has(row.oldPath)} disabled={!!busy} onChange={() => toggle(row.oldPath)} />{' '}
                  <code>{row.oldPath}</code> → <code>{row.newPath}</code> ({row.role})
                </label>
                <br />
                <small>{row.referrers.length ? `Référents mis à jour : ${row.referrers.join(', ')}` : 'Aucun référent trouvé.'}</small>
              </li>
            ))}
          </ul>
          <button type="button" disabled={!!busy} onClick={() => setChecked(new Set(rows.map(({ oldPath }) => oldPath)))}>Tout cocher</button>{' '}
          <button type="button" disabled={!!busy || checked.size === 0} onClick={() => void apply()}>
            Appliquer et ouvrir la PR ({checked.size})
          </button>
        </>
      )}
      {result && (
        <p role="status">
          Branche {result.branch} créée.{' '}
          {result.pullRequestUrl
            ? <>PR ouverte : <a href={result.pullRequestUrl} target="_blank" rel="noreferrer">{result.pullRequestUrl}</a></>
            : `La PR n’a pas pu s’ouvrir (${result.pullRequestError}) : relisez la branche, puis ouvrez la PR depuis le panneau de droite.`}
        </p>
      )}
      {' '}
      <button type="button" onClick={() => dialog.current?.close()} disabled={!!busy}>Fermer</button>
    </dialog>
  )
}

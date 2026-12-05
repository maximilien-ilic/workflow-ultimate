import { useCallback, useEffect, useState } from 'react'
import type { AgentSession, Checkpoint, IpcResponse } from '../../../shared/ipc'
import { agentLabel } from '../../../shared/agent-label'
import { pointsOfSession, type LoadedCheckpoints } from './checkpoint-view'

type Props = { projectId: string; worktreePath: string; onRestored: () => Promise<void> }
type Diff = IpcResponse<'checkpoints:diff'>

const formatDate = (ms: number) => new Date(ms).toLocaleString('fr-FR')

// Points de reprise de la session d'agent du worktree : diff avec l'état actuel, restauration confirmée.
export function Checkpoints({ projectId, worktreePath, onRestored }: Props) {
  const [sessions, setSessions] = useState<AgentSession[]>([])
  const [sessionId, setSessionId] = useState('')
  const [loaded, setLoaded] = useState<LoadedCheckpoints | null>(null)
  const [diff, setDiff] = useState<{ sessionId: string; id: string; value: Diff } | null>(null)
  const [confirming, setConfirming] = useState<{ sessionId: string; point: Checkpoint } | null>(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  const load = useCallback(async (id: string) => {
    try {
      const listed = await window.wu.invoke('checkpoints:list', { projectId, worktreePath, sessionId: id })
      setLoaded({ sessionId: id, ...listed })
    } catch (cause) {
      setError(String(cause))
    }
  }, [projectId, worktreePath])

  useEffect(() => {
    let cancelled = false
    void window.wu.invoke('agents:list', {}).then((all) => {
      if (cancelled) return
      const here = all.filter(({ cwd }) => cwd === worktreePath)
      setSessions(here)
      setSessionId(here[0]?.id ?? '')
    }).catch((cause: unknown) => setError(String(cause)))
    return () => { cancelled = true }
  }, [worktreePath])

  useEffect(() => {
    if (!sessionId) return
    let cancelled = false
    void window.wu.invoke('checkpoints:list', { projectId, worktreePath, sessionId }).then((listed) => {
      if (cancelled) return
      setLoaded({ sessionId, ...listed })
    }).catch((cause: unknown) => setError(String(cause)))
    return () => { cancelled = true }
  }, [projectId, worktreePath, sessionId])

  const view = pointsOfSession(loaded, sessionId)
  const points = view?.points ?? []
  const shownDiff = diff?.sessionId === sessionId ? diff : null
  const shownConfirmation = confirming?.sessionId === sessionId ? confirming : null
  const showDiff = async (id: string) => {
    setError('')
    try {
      const value = await window.wu.invoke('checkpoints:diff', { projectId, worktreePath, sessionId, id })
      setDiff({ sessionId, id, value })
    } catch (cause) {
      setError(String(cause))
    }
  }
  const restore = async ({ sessionId: id, point }: { sessionId: string; point: Checkpoint }) => {
    setError('')
    try {
      await window.wu.invoke('checkpoints:restore', {
        projectId, worktreePath, sessionId: id, id: point.id, confirmed: true, discardUnsaved: view?.unsaved ?? false,
      })
      setStatus(`Worktree restauré au point du ${formatDate(point.createdAt)}.`)
      setConfirming(null)
      setDiff(null)
      await Promise.all([load(id), onRestored()])
    } catch (cause) {
      setError(String(cause))
    }
  }

  if (sessions.length === 0) return null
  return (
    <section className="review-checkpoints" aria-label="Points de reprise" tabIndex={0}>
      <h3>Points de reprise</h3>
      {sessions.length > 1 && (
        <label>
          Session{' '}
          <select value={sessionId} onChange={(e) => {
              setSessionId(e.target.value)
              setDiff(null)
              setConfirming(null)
            }}>
            {sessions.map((session) => (
              <option key={session.id} value={session.id}>
                {agentLabel[session.agent]} · {formatDate(session.updatedAt)}
              </option>
            ))}
          </select>
        </label>
      )}
      {!view && <p>Chargement des points…</p>}
      {view && points.length === 0 && <p>Aucun point : un point est enregistré à la fin de chaque tour de l’agent.</p>}
      <ul aria-label="Points enregistrés">
        {points.map((point) => (
          <li key={point.id}>
            <span>{formatDate(point.createdAt)}</span>{' '}
            <button type="button" onClick={() => void showDiff(point.id)}>Voir le diff</button>{' '}
            <button type="button" onClick={() => setConfirming({ sessionId, point })}>Restaurer…</button>
          </li>
        ))}
      </ul>
      {shownDiff && (
        <div>
          <p>Ce que la restauration de ce point changerait ({shownDiff.value.files.length} fichier(s)) :</p>
          <pre aria-label="Diff du point de reprise" tabIndex={0}>{shownDiff.value.patch || 'Aucune différence.'}</pre>
        </div>
      )}
      {shownConfirmation && (
        <div role="alertdialog" aria-label="Confirmer la restauration">
          <p>
            Restaurer le worktree au point du {formatDate(shownConfirmation.point.createdAt)} ?
            Les fichiers seront remplacés.
          </p>
          {view?.unsaved && (
            <p role="alert">
              Des changements non sauvés par un point de reprise seront perdus.
            </p>
          )}
          <button type="button" className="primary-action" onClick={() => void restore(shownConfirmation)}>
            Confirmer la restauration
          </button>{' '}
          <button type="button" onClick={() => setConfirming(null)}>Annuler</button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
    </section>
  )
}

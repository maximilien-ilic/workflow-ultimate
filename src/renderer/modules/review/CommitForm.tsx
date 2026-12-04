import { useState } from 'react'
import type { ReviewGuardAlert } from '../../../shared/ipc'

type Props = {
  projectId: string
  worktreePath: string
  checkedPaths: string[]
  onCommitted: () => Promise<void>
  onSuggestMessage: () => Promise<void>
}

type Operation = 'commit' | 'push'
type Warning = { operation: Operation; selection: string; alerts: ReviewGuardAlert[] }

// Commit des fichiers de la sélection affichée, puis push à la demande.
export function CommitForm({ projectId, worktreePath, checkedPaths, onCommitted, onSuggestMessage }: Props) {
  const [message, setMessage] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [warning, setWarning] = useState<Warning | null>(null)
  const worktree = { projectId, worktreePath }
  const selection = JSON.stringify(checkedPaths)
  const confirmation = warning?.operation === 'push' || warning?.selection === selection ? warning : null

  const commit = async () => {
    const { sha } = await window.wu.invoke('review:commit', { ...worktree, message, paths: checkedPaths })
    setMessage('')
    setStatus(`Commit ${sha.slice(0, 7)} créé.`)
    await onCommitted()
  }
  const push = async () => {
    const { output } = await window.wu.invoke('review:push', worktree)
    setStatus(output || 'Branche poussée.')
  }
  const run = async (action: () => Promise<void>) => {
    if (pending) return
    setPending(true)
    setError('')
    setWarning(null)
    setStatus('')
    try {
      await action()
    } catch (cause) {
      setError(String(cause))
    } finally {
      setPending(false)
    }
  }

  const check = (operation: Operation) => run(async () => {
    const paths = operation === 'commit' ? checkedPaths : undefined
    const alerts = await window.wu.invoke('review:guards', { ...worktree, paths })
    if (alerts.length) {
      setWarning({ operation, selection, alerts })
      return
    }
    await (operation === 'commit' ? commit : push)()
  })

  return (
    <form
      className="commit-form"
      aria-label="Commit"
      onSubmit={(e) => {
        e.preventDefault()
        void check('commit')
      }}
    >
      <textarea
        aria-label="Message de commit"
        disabled={pending}
        value={message}
        onChange={(e) => {
          setMessage(e.target.value)
          setWarning(null)
        }}
        placeholder="feat(module): ce qui change"
      />
      <button className="primary-action" type="submit" disabled={pending || !message.trim() || checkedPaths.length === 0}>
        Commiter
      </button>
      <button type="button" disabled={pending || checkedPaths.length === 0} onClick={() => void run(onSuggestMessage)}>
        Demander un message à un agent
      </button>
      <button type="button" disabled={pending} onClick={() => void check('push')}>
        Pousser
      </button>
      {confirmation && (
        <div className="commit-guard">
          <div className="commit-guard-alert" role="alert">
            <strong>Vérifiez ces changements avant de poursuivre.</strong>
            <ul>
              {confirmation.alerts.map(({ path, reason }) => (
                <li key={JSON.stringify([path, reason])}>{path} — {reason}</li>
              ))}
            </ul>
          </div>
          <button type="button" onClick={() => setWarning(null)}>Annuler</button>
          <button
            type="button"
            onClick={() => void run(confirmation.operation === 'commit' ? commit : push)}
          >
            {confirmation.operation === 'commit' ? 'Commiter quand même' : 'Pousser quand même'}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
    </form>
  )
}

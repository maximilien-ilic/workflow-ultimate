import { useState } from 'react'
import type { IpcResponse } from '../../../shared/ipc'

type Props = {
  projectId: string
  worktreePath: string
  checkedPaths: string[]
  onCommitted: () => Promise<void>
  onSuggestMessage: () => Promise<void>
}

type Operation = 'commit' | 'push'
type Warning = IpcResponse<'review:guardAnalysis'> & { operation: Operation; selection: string; changed: boolean }

// Commit des fichiers de la sélection affichée, puis push à la demande.
export function CommitForm({ projectId, worktreePath, checkedPaths, onCommitted, onSuggestMessage }: Props) {
  const [message, setMessage] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [hookOutput, setHookOutput] = useState<string | null>(null)
  const [warning, setWarning] = useState<Warning | null>(null)
  const worktree = { projectId, worktreePath }
  const selection = JSON.stringify(checkedPaths)
  const confirmation = warning?.operation === 'push' || warning?.selection === selection ? warning : null

  const commit = async () => {
    const unsubscribe = window.wu.onCommitProgress((event) => {
      if (event.projectId === projectId && event.worktreePath === worktreePath) setHookOutput(event.output)
    })
    try {
      const { sha } = await window.wu.invoke('review:commit', { ...worktree, message, paths: checkedPaths })
      setMessage('')
      setStatus(`Commit ${sha.slice(0, 7)} créé.`)
    } finally {
      unsubscribe()
      setHookOutput(null)
    }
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

  const check = (operation: Operation, previous?: Warning) => run(async () => {
    const paths = operation === 'commit' ? checkedPaths : undefined
    const analysis = await window.wu.invoke('review:guardAnalysis', { ...worktree, paths })
    const changed = previous !== undefined && analysis.fingerprint !== previous.fingerprint
    if (changed || (!previous && analysis.alerts.length)) {
      setWarning({ operation, selection, ...analysis, changed })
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
            <strong>{confirmation.changed
              ? 'L’état a changé. Vérifiez à nouveau les changements avant de poursuivre.'
              : 'Vérifiez ces changements avant de poursuivre.'}</strong>
            {confirmation.alerts.length > 0 && (
              <ul>
                {confirmation.alerts.map(({ path, reason }) => (
                  <li key={JSON.stringify([path, reason])}>{path} — {reason}</li>
                ))}
              </ul>
            )}
          </div>
          <button type="button" onClick={() => setWarning(null)}>Annuler</button>
          <button
            type="button"
            onClick={() => void check(confirmation.operation, confirmation)}
          >
            {confirmation.operation === 'commit' ? 'Commiter quand même' : 'Pousser quand même'}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {hookOutput !== null && (
        <div className="commit-hook">
          <p role="status">Hook en cours…</p>
          {hookOutput && <pre>{hookOutput}</pre>}
        </div>
      )}
      {status && <p role="status">{status}</p>}
    </form>
  )
}

import { useEffect, useRef, useState } from 'react'

type Props = {
  projectId: string
  worktreePath: string
  path: string
  visible: boolean
  changed: boolean
  onShowDiff: () => void
  onSaved: () => void
}

const MESSAGE_BINARY = 'Fichier binaire ou non UTF-8 : pas d’édition.'

// Fichier du worktree dans Monaco : lecture seule d'abord, « Modifier » ouvre l'édition, Ctrl+S enregistre.
// shortcut: les modifications non enregistrées sont perdues à la fermeture de l'onglet ou au changement de worktree, à revoir si on perd du travail.
export function FileTab({ projectId, worktreePath, path, visible, changed, onShowDiff, onSaved }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<import('monaco-editor').editor.IStandaloneCodeEditor | null>(null)
  const fingerprint = useRef('')
  const [editing, setEditing] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('Chargement…')
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const [{ monaco, languageOf }, file] = await Promise.all([
        import('./monaco'),
        window.wu.invoke('review:readFile', { projectId, worktreePath, path }),
      ])
      if (cancelled || !host.current) return
      fingerprint.current = file.fingerprint
      if (file.binary) return setMessage(MESSAGE_BINARY)
      const model = monaco.editor.createModel(file.content, languageOf(path))
      editor.current = monaco.editor.create(host.current, {
        model, readOnly: true, automaticLayout: true, ariaLabel: `Fichier ${path}`, stickyScroll: { enabled: false },
      })
      model.onDidChangeContent(() => setDirty(true))
      setMessage('')
    })().catch((e: unknown) => {
      if (cancelled) return
      setMessage('')
      setError(String(e))
    })
    return () => {
      cancelled = true
      const model = editor.current?.getModel()
      editor.current?.dispose()
      model?.dispose()
      editor.current = null
    }
  }, [projectId, worktreePath, path])

  const startEditing = () => {
    editor.current?.updateOptions({ readOnly: false })
    editor.current?.focus()
    setEditing(true)
  }
  const save = async () => {
    if (!editing || !dirty || saving || !editor.current) return
    setError('')
    setSaving(true)
    const content = editor.current.getValue()
    try {
      const saved = await window.wu.invoke('review:writeFile', {
        projectId, worktreePath, path, content, fingerprint: fingerprint.current,
      })
      fingerprint.current = saved.fingerprint
      // La saisie continue pendant l'écriture : seul le texte envoyé est enregistré.
      setDirty(editor.current?.getValue() !== content)
      onSaved()
    } catch (e) {
      setError(String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="review-file"
      hidden={!visible}
      onKeyDown={(e) => {
        if (!e.ctrlKey || e.key.toLowerCase() !== 's') return
        e.preventDefault()
        void save()
      }}
    >
      <div className="review-file-bar">
        <strong>{path}</strong>
        {changed && <button onClick={onShowDiff}>Voir le diff</button>}
        {editing
          ? <button onClick={() => void save()} disabled={!dirty || saving}>Enregistrer</button>
          : <button onClick={startEditing} disabled={Boolean(message)}>Modifier</button>}
        {dirty && <span role="status">Modifié, non enregistré</span>}
      </div>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      <div ref={host} className="review-file-editor" aria-label={`Éditeur de ${path}`} />
    </div>
  )
}

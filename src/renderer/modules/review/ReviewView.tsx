import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChangedFile, ReviewCommentSide } from '../../../shared/ipc'
import { agentStore, startAgent } from '../agents/agent-store'
import { registerCommand } from '../palette/commands'
import { CommitForm } from './CommitForm'
import { ReviewComments, type CommentAnchor, type ReviewCommentEditor } from './ReviewComments'
import { terminalStore } from '../terminals/terminal-store'
import './review.css'

type Target = {
  request: number
  projectId: string
  worktreePath: string
  mergeBase: string
  head: string
  headFiles: string[]
  base: string
  files: ChangedFile[]
}
type Monaco = (typeof import('./monaco'))['monaco']

const statusLetter: Record<ChangedFile['status'], string> = {
  added: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R',
}
const statusText: Record<ChangedFile['status'], string> = {
  added: 'ajouté',
  modified: 'modifié',
  deleted: 'supprimé',
  renamed: 'renommé',
}

const MESSAGE_BINARY = 'Fichier binaire ou trop gros : pas de diff affiché.'
const MESSAGE_LOADING_CHANGES = 'Chargement des fichiers modifiés…'
const MESSAGE_NO_WORKTREE = 'Sélectionnez un worktree dans la barre latérale.'

function labelDiffEditors(diff: import('monaco-editor').editor.IStandaloneDiffEditor) {
  // Monaco réinitialise les libellés des sous-éditeurs lors des changements de disposition.
  diff.getOriginalEditor().updateOptions({ ariaLabel: 'Avant les modifications' })
  diff.getModifiedEditor().updateOptions({ ariaLabel: 'Après les modifications' })
}

function createDiffEditor(monaco: Monaco, container: HTMLElement, inline: boolean) {
  const diff = monaco.editor.createDiffEditor(container, {
    readOnly: true,
    automaticLayout: true,
    renderSideBySide: !inline,
    useInlineViewWhenSpaceIsLimited: false,
    originalEditable: false,
    stickyScroll: { enabled: false }, // inutile pour lire un diff
  })
  labelDiffEditors(diff)
  return diff
}

function languageOf(monaco: Monaco, path: string): string | undefined {
  return monaco.languages
    .getLanguages()
    .find((language: { extensions?: string[] }) => language.extensions?.some((ext) => path.endsWith(ext)))?.id
}

function clearVersions(diff: import('monaco-editor').editor.IStandaloneDiffEditor) {
  const model = diff.getModel()
  diff.setModel(null)
  model?.original.dispose()
  model?.modified.dispose()
}

function showVersions(
  monaco: Monaco,
  diff: import('monaco-editor').editor.IStandaloneDiffEditor,
  path: string,
  versions: { before: string; after: string },
) {
  const language = languageOf(monaco, path)
  diff.setModel({
    original: monaco.editor.createModel(versions.before, language),
    modified: monaco.editor.createModel(versions.after, language),
  })
}

// Worktree du terminal actif : celui dont le chemin est le dossier courant de l'onglet.
async function activeWorktree(): Promise<{ projectId: string; worktreePath: string } | null> {
  const cwd = terminalStore.activeCwd()
  if (!cwd) return null
  for (const project of await window.wu.invoke('projects:list', {})) {
    const worktrees = await window.wu.invoke('worktrees:list', { projectId: project.id }).catch(() => [])
    if (worktrees.some((w) => w.path === cwd)) return { projectId: project.id, worktreePath: cwd }
  }
  return null
}

// Diff du worktree actif (Ctrl+Shift+G) : fichiers à gauche, diff Monaco à droite, Alt+↓/↑ pour naviguer.
export function ReviewView({ projectId, worktreePath }: { projectId?: string; worktreePath?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const filesList = useRef<HTMLUListElement>(null)
  const editor = useRef<import('monaco-editor').editor.IStandaloneDiffEditor | null>(null)
  const opening = useRef(0)
  const [target, setTarget] = useState<Target | null>(null)
  const [selected, setSelected] = useState(0)
  const [inline, setInline] = useState(false)
  const inlineRef = useRef(inline)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [fileMessage, setFileMessage] = useState<string | null>(null)
  const [anchor, setAnchor] = useState<CommentAnchor & { file: ChangedFile }>()
  const commentEditor = useRef<ReviewCommentEditor>(null)

  const [excluded, setExcluded] = useState<Set<string>>(new Set()) // fichiers décochés pour le commit

  const loadChanges = useCallback(async (wt: { projectId: string; worktreePath: string }, request: number) => {
    const modal = dialog.current
    if (request !== opening.current || !modal?.open) return
    setError('')
    setMessage(MESSAGE_LOADING_CHANGES)
    try {
      const changes = await window.wu.invoke('review:comparison', wt)
      if (request !== opening.current || !modal.open) return
      setFileMessage(null)
      setTarget({ ...wt, ...changes, request })
      setSelected(0)
      setExcluded(new Set())
      setMessage(changes.files.length === 0 ? `Aucun changement par rapport à ${changes.base}.` : '')
    } catch (e) {
      if (request === opening.current && modal.open) setError(String(e))
    }
  }, [])

  const open = useCallback(async () => {
    const fromTerminal = document.activeElement?.closest('.terminal-host')
    const request = ++opening.current
    const modal = dialog.current
    if (!modal) return
    if (!modal.open) modal.showModal()
    setTarget(null)
    setError('')
    setMessage(MESSAGE_LOADING_CHANGES)
    setFileMessage(null)
    try {
      const selection = projectId && worktreePath ? { projectId, worktreePath } : null
      const wt = fromTerminal ? (await activeWorktree()) ?? selection : selection
      if (request !== opening.current || !modal.open) return
      if (wt) await loadChanges(wt, request)
      else setMessage(MESSAGE_NO_WORKTREE)
    } catch (e) {
      if (request === opening.current && modal.open) setError(String(e))
    }
  }, [loadChanges, projectId, worktreePath])

  const toggleIncluded = (path: string) =>
    setExcluded((previous) => {
      const next = new Set(previous)
      if (!next.delete(path)) next.add(path)
      return next
    })
  const checkedPaths = [...new Set(target?.files
    .filter((file) => !excluded.has(file.path))
    .flatMap(({ path, oldPath }) => oldPath ? [oldPath, path] : [path]))]

  const suggestMessage = async () => {
    if (!target) return
    const title = 'Message de commit'
    const prompt = 'Propose un message de commit pour les changements non commités des fichiers sélectionnés. '
      + 'Réponds avec le message seul, sans modifier le dépôt ni créer de commit. '
      + `Fichiers (liste JSON) : ${JSON.stringify(checkedPaths)}`
    const active = terminalStore.activePane()
    const agent = active ? agentStore.get(active)?.agent : undefined
    const terminalId = await startAgent(target.worktreePath, title, { agent, prompt })
    if (target.request === opening.current) dialog.current?.close()
    terminalStore.openAttachedTab(target.worktreePath, title, terminalId)
  }

  useEffect(
    () =>
      registerCommand({
        id: 'review.open',
        title: 'Voir le diff du worktree',
        keybinding: 'Ctrl+Shift+G',
        run: () => void open(),
      }),
    [open],
  )

  // Affiche le fichier sélectionné (Monaco chargé à la première ouverture seulement).
  const file = target?.files[selected]
  const compareHead = Boolean(file && target?.headFiles.includes(file.path))
  useLayoutEffect(() => {
    inlineRef.current = inline
    if (editor.current) {
      editor.current.updateOptions({ renderSideBySide: !inline })
      labelDiffEditors(editor.current)
    }
  }, [inline])

  useLayoutEffect(() => {
    if (!target || !file || !host.current) return
    let cancelled = false
    const cursorListeners: { dispose(): void }[] = []
    const container = host.current
    const request = opening.current
    const stillSelected = () => !cancelled && request === opening.current && dialog.current?.open
    void (async () => {
      const [{ monaco }, versions] = await Promise.all([
        import('./monaco'),
        window.wu.invoke('review:file', {
          projectId: target.projectId,
          worktreePath: target.worktreePath,
          mergeBase: compareHead ? target.head : target.mergeBase,
          file,
        }),
      ])
      if (!stillSelected()) return
      if (!versions.binary) {
        editor.current ??= createDiffEditor(monaco, container, inlineRef.current)
        showVersions(monaco, editor.current, file.path, versions)
        const defaultSide = file.status === 'deleted' ? 'before' : 'after'
        const bindSide = (side: ReviewCommentSide, pane: import('monaco-editor').editor.ICodeEditor) => {
          const maxLine = pane.getModel()?.getLineCount() ?? 1
          const selectLine = (line: number) => {
            const position = { side, line, maxLine }
            setAnchor({ file, ...position })
            commentEditor.current?.selectLine(file.path, position)
          }
          if (side === defaultSide) setAnchor({ file, side, line: 1, maxLine })
          cursorListeners.push(
            pane.onDidChangeCursorPosition(({ position }) => {
              if (pane.hasTextFocus()) selectLine(position.lineNumber)
            }),
            pane.onDidFocusEditorText(() => selectLine(pane.getPosition()?.lineNumber ?? 1)),
            pane.onMouseDown(({ target: { position } }) => {
              if (position) selectLine(position.lineNumber)
            }),
          )
        }
        if (file.status !== 'added') bindSide('before', editor.current.getOriginalEditor())
        if (file.status !== 'deleted') bindSide('after', editor.current.getModifiedEditor())
      }
      setFileMessage(versions.binary ? MESSAGE_BINARY : '')
    })().catch((e: unknown) => {
      if (stillSelected()) {
        setFileMessage('')
        setError(String(e))
      }
    })
    return () => {
      cancelled = true
      for (const listener of cursorListeners) listener.dispose()
      if (editor.current) clearVersions(editor.current)
    }
  }, [target, file, compareHead])

  useLayoutEffect(() => () => {
    if (editor.current) {
      clearVersions(editor.current)
      editor.current.dispose()
      editor.current = null
    }
  }, [])

  const count = target?.files.length ?? 0
  const status = message || (file && (fileMessage ?? `Chargement du diff de ${file.path}…`))
  const activeAnchor = anchor?.file === file ? anchor : undefined

  function navigateFile(direction: -1 | 1, source: EventTarget) {
    const next = (selected + direction + count) % count
    const list = filesList.current
    if (next !== selected && source instanceof Node && (host.current?.contains(source) || list?.contains(source))) {
      // Retirer le modèle de Monaco efface son focus. Le bouton du nouveau fichier le garde.
      list?.children[next]?.querySelector('button')?.focus()
    }
    setSelected(next)
  }

  return (
    <dialog
      ref={dialog}
      className="review"
      aria-label="Diff du worktree"
      onKeyDown={(e) => {
        if (!e.altKey || count === 0) return
        if (e.target instanceof Element && e.target.closest('.review-comments')) return
        if (e.key === 'ArrowDown') navigateFile(1, e.target)
        else if (e.key === 'ArrowUp') navigateFile(-1, e.target)
        else return
        if (count > 1) {
          setFileMessage(null)
          setError('')
        }
        e.preventDefault()
      }}
      onClose={(event) => {
        if (event.currentTarget.open) return
        opening.current++
        setTarget(null)
        setFileMessage(null)
        if (editor.current) {
          clearVersions(editor.current)
          editor.current.dispose()
          editor.current = null
        }
      }}
    >
      <header>
        <h2>Diff {target ? `par rapport à ${compareHead ? 'HEAD' : target.base}` : ''}</h2>
        <button onClick={() => setInline((v) => !v)}>{inline ? 'Côte à côte' : 'En ligne'}</button>
        <button onClick={() => dialog.current?.close()}>Fermer</button>
      </header>
      <div role="status">{status && !error && <p>{status}</p>}</div>
      {error && <p role="alert">{error}</p>}
      <div className="review-body">
        <ul ref={filesList} aria-label="Fichiers modifiés">
          {target?.files.map((f, i) => (
            <li key={f.path}>
              <input
                type="checkbox"
                aria-label={`Inclure ${f.path} dans le commit`}
                checked={!excluded.has(f.path)}
                onChange={() => toggleIncluded(f.path)}
              />
              <button
                aria-current={i === selected}
                onClick={() => {
                  if (i !== selected) {
                    setFileMessage(null)
                    setError('')
                  }
                  setSelected(i)
                }}
                title={statusText[f.status]}
              >
                <span aria-hidden="true">{statusLetter[f.status]}</span> {f.oldPath ? `${f.oldPath} → ` : ''}
                {f.path}
              </button>
            </li>
          ))}
        </ul>
        <div ref={host} className="review-editor" />
      </div>
      {target && (
        <ReviewComments
          ref={commentEditor}
          key={target.request}
          projectId={target.projectId}
          worktreePath={target.worktreePath}
          filePath={file?.path}
          anchor={activeAnchor}
        />
      )}
      {target && (
        <CommitForm
          projectId={target.projectId}
          worktreePath={target.worktreePath}
          checkedPaths={checkedPaths}
          onCommitted={() => loadChanges({ projectId: target.projectId, worktreePath: target.worktreePath }, target.request)}
          onSuggestMessage={suggestMessage}
        />
      )}
    </dialog>
  )
}

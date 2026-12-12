import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChangedFile, ReviewCommentSide } from '../../../shared/ipc'
import { agentStore, startAgent } from '../agents/agent-store'
import { registerCommand } from '../palette/commands'
import { Checkpoints } from './Checkpoints'
import { FileTab } from './FileTab'
import { closeTab, openTabs, type FileTabs } from './file-tabs'
import { CommitForm } from './CommitForm'
import { ReviewComments, type CommentAnchor, type ReviewCommentEditor } from './ReviewComments'
import { terminalStore } from '../terminals/terminal-store'
import './review.css'

type Worktree = { projectId: string; worktreePath: string }
const worktreeOf = ({ projectId, worktreePath }: Worktree) => ({ projectId, worktreePath })
const worktreeKey = ({ projectId, worktreePath }: Worktree) => JSON.stringify([projectId, worktreePath])

type Target = Worktree & {
  request: number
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

function clearVersions(diff: import('monaco-editor').editor.IStandaloneDiffEditor) {
  const model = diff.getModel()
  diff.setModel(null)
  model?.original.dispose()
  model?.modified.dispose()
}

function showVersions(
  monaco: Monaco,
  diff: import('monaco-editor').editor.IStandaloneDiffEditor,
  language: string | undefined,
  versions: { before: string; after: string },
) {
  diff.setModel({
    original: monaco.editor.createModel(versions.before, language),
    modified: monaco.editor.createModel(versions.after, language),
  })
}

// Diff du worktree actif (Ctrl+Shift+G) : fichiers à gauche, diff Monaco à droite, Alt+↓/↑ pour naviguer.
export function ReviewView({ active, onOpen, onClose, projectId, worktreePath }: {
  active: boolean
  onOpen: (terminalCwd?: string) => void
  onClose: () => void
  projectId?: string
  worktreePath?: string
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const filesList = useRef<HTMLUListElement>(null)
  const editor = useRef<import('monaco-editor').editor.IStandaloneDiffEditor | null>(null)
  const opening = useRef(0)
  const [loaded, setTarget] = useState<Target | null>(null)
  const [visited, setVisited] = useState<Worktree[]>([])
  const [reload, setReload] = useState(0)
  const activeKey = useRef<string | null>(null)
  const target = active && loaded?.projectId === projectId && loaded?.worktreePath === worktreePath ? loaded : null
  const [selected, setSelected] = useState(0)
  const [inline, setInline] = useState(false)
  const inlineRef = useRef(inline)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [fileMessage, setFileMessage] = useState<string | null>(null)
  const [anchor, setAnchor] = useState<CommentAnchor & { file: ChangedFile }>()
  const commentEditor = useRef<ReviewCommentEditor>(null)

  const [tabs, setTabs] = useState<FileTabs>({ paths: [], current: null })
  const [tabsOwner, setTabsOwner] = useState(projectId && worktreePath && worktreeKey({ projectId, worktreePath }))
  const currentOwner = projectId && worktreePath && worktreeKey({ projectId, worktreePath })
  if (tabsOwner !== currentOwner) {
    setTabsOwner(currentOwner)
    setTabs({ paths: [], current: null })
  }

  const [excluded, setExcluded] = useState<Set<string>>(new Set()) // fichiers décochés pour le commit

  const loadChanges = useCallback(async (wt: Worktree, request: number, reset = false, preserveSelection = false) => {
    if (request !== opening.current) return
    if (reset) {
      setTarget(null)
      setFileMessage(null)
    }
    setError('')
    setMessage(MESSAGE_LOADING_CHANGES)
    try {
      const changes = await window.wu.invoke('review:comparison', wt)
      if (request !== opening.current) return
      setFileMessage(null)
      setTarget({ ...wt, ...changes, request })
      setVisited((previous) => previous.some((other) => worktreeKey(other) === worktreeKey(wt))
        ? previous
        : [...previous, wt])
      setSelected(0)
      const changedPaths = new Set(changes.files.map(({ path }) => path))
      setExcluded((previous) => preserveSelection
        ? new Set([...previous].filter((path) => changedPaths.has(path)))
        : new Set())
      setMessage(changes.files.length === 0 ? `Aucun changement par rapport à ${changes.base}.` : '')
    } catch (e) {
      if (request === opening.current) setError(String(e))
    }
  }, [])

  const open = useCallback(() => {
    const fromTerminal = document.activeElement?.closest('.terminal-host')
    onOpen(fromTerminal ? terminalStore.activeCwd() ?? undefined : undefined)
    setReload((previous) => previous + 1)
  }, [onOpen])

  useLayoutEffect(() => {
    if (!active) return
    const request = ++opening.current
    const worktree = projectId && worktreePath ? { projectId, worktreePath } : null
    activeKey.current = worktree && worktreeKey(worktree)
    if (worktree) void loadChanges(worktree, request, true)
  }, [active, projectId, worktreePath, reload, loadChanges])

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
    if (target.request === opening.current) onClose()
    terminalStore.openAttachedTab(target.worktreePath, title, terminalId)
  }

  useEffect(
    () =>
      registerCommand({
        id: 'review.open',
        title: 'Voir le diff du worktree',
        keybinding: 'Ctrl+Shift+G',
        run: open,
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
    const stillSelected = () => !cancelled && request === opening.current
    void (async () => {
      const [{ monaco, languageOf }, versions] = await Promise.all([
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
        showVersions(monaco, editor.current, languageOf(file.path), versions)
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

  const cancelReview = useCallback(() => {
    activeKey.current = null
    opening.current++
    if (editor.current) {
      clearVersions(editor.current)
      editor.current.dispose()
      editor.current = null
    }
  }, [])

  useLayoutEffect(() => {
    if (!active) return
    heading.current?.focus()
    return cancelReview
  }, [active, cancelReview])

  const count = target?.files.length ?? 0
  const openableFiles = target?.files.filter(({ status }) => status !== 'deleted').map(({ path }) => path) ?? []
  const showDiffOf = (path: string) => {
    setSelected(Math.max(0, target?.files.findIndex((other) => other.path === path) ?? 0))
    setTabs((previous) => ({ ...previous, current: null }))
  }
  const status = projectId && worktreePath
    ? message || (file && (fileMessage ?? `Chargement du diff de ${file.path}…`))
    : MESSAGE_NO_WORKTREE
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
    <section
      className="review shell-tile"
      hidden={!active}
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
    >
      <header>
        <h2 ref={heading} tabIndex={-1}>Diff {target ? `par rapport à ${compareHead ? 'HEAD' : target.base}` : ''}</h2>
        <button onClick={() => setInline((v) => !v)}>{inline ? 'Côte à côte' : 'En ligne'}</button>
        {file && file.status !== 'deleted' && (
          <button onClick={() => setTabs((previous) => openTabs(previous, [file.path]))}>
            Ouvrir {file.path} dans un onglet
          </button>
        )}
        <button disabled={openableFiles.length === 0} onClick={() => setTabs((previous) => openTabs(previous, openableFiles))}>
          Ouvrir tous les fichiers modifiés
        </button>
      </header>
      {tabs.paths.length > 0 && (
        <div role="tablist" aria-label="Onglets de la revue" className="review-tabs">
          <button role="tab" aria-selected={tabs.current === null} onClick={() => setTabs({ ...tabs, current: null })}>Diff</button>
          {tabs.paths.map((path) => (
            <span key={path} className="review-tab">
              <button role="tab" aria-selected={tabs.current === path} title={path} onClick={() => setTabs({ ...tabs, current: path })}>
                {path.slice(path.lastIndexOf('/') + 1)}
              </button>
              <button aria-label={`Fermer ${path}`} onClick={() => setTabs(closeTab(tabs, path))}>×</button>
            </span>
          ))}
        </div>
      )}
      <div role="status">{status && (!error || !projectId || !worktreePath) && <p>{status}</p>}</div>
      {error && projectId && worktreePath && <p role="alert">{error}</p>}
      {target && tabs.paths.map((path) => (
        <FileTab
          key={`${worktreeKey(target)}:${path}`}
          {...worktreeOf(target)}
          path={path}
          visible={tabs.current === path}
          changed={target.files.some((other) => other.path === path)}
          onShowDiff={() => showDiffOf(path)}
          onSaved={() => {
            if (activeKey.current === worktreeKey(target)) {
              void loadChanges(worktreeOf(target), ++opening.current, false, true)
            }
          }}
        />
      ))}
      <div className="review-body" hidden={tabs.current !== null}>
        <ul ref={filesList} aria-label="Fichiers modifiés">
          {target?.files.map((file, i) => {
            const separator = file.path.lastIndexOf('/')
            const name = file.path.slice(separator + 1)
            const folder = separator < 0 ? '' : file.path.slice(0, separator)
            return (
              <li key={file.path}>
                <input
                  type="checkbox"
                  aria-label={`Inclure ${file.path} dans le commit`}
                  checked={!excluded.has(file.path)}
                  onChange={() => toggleIncluded(file.path)}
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
                  title={`${file.oldPath ? `${file.oldPath} → ` : ''}${file.path} · ${statusText[file.status]}`}
                >
                  <span aria-hidden="true" data-file-status={file.status}>{statusLetter[file.status]}</span>{' '}
                  <span className="review-file-name">
                    {name}
                    {folder && <small>{folder}</small>}
                    {file.oldPath && <small>Ancien chemin {file.oldPath}</small>}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
        <div ref={host} className="review-editor" />
      </div>
      {visited.map((worktree) => {
        const key = worktreeKey(worktree)
        const visible = target !== null && key === worktreeKey(target)
        return (
          <Fragment key={key}>
            <div className="review-tools" hidden={!visible}>
              <div className="review-notes">
                <ReviewComments
                  {...worktree}
                  canReview={visible && count > 0}
                  ref={visible ? commentEditor : undefined}
                  filePath={visible ? file?.path : undefined}
                  anchor={visible ? activeAnchor : undefined}
                />
                <Checkpoints
                  {...worktree}
                  visible={visible}
                  onRestored={async () => {
                    if (activeKey.current === key) await loadChanges(worktree, ++opening.current)
                  }}
                />
              </div>
            </div>
            <div className="review-commit" hidden={!visible}>
              <CommitForm
                {...worktree}
                checkedPaths={visible ? checkedPaths : []}
                onCommitted={async () => {
                  if (activeKey.current === key) await loadChanges(worktree, ++opening.current)
                }}
                onSuggestMessage={suggestMessage}
              />
            </div>
          </Fragment>
        )
      })}
    </section>
  )
}

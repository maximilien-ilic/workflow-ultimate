import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { maxAgentPromptLength, type AgentSession, type PromptCatalog } from '../../../shared/ipc'
import { agentLabel } from '../../../shared/agent-label'
import type { LaunchChoice } from '../../../shared/model-routing'
import { agentStore, startAgent } from '../agents/agent-store'
import { registerCommand } from '../palette/commands'
import { selectionLabel, worktreeLabel, type ProjectGroup, type WorktreeSelection } from '../projects/workspace'
import { terminalStore } from '../terminals/terminal-store'
import { ComposerContext, type ContextSource } from './ComposerContext'
import { LibraryPanel } from './LibraryPanel'
import { ModelChoicePanel } from './ModelChoicePanel'
import { editFields, missingField, structure, templateFields, type Field } from './fields'
import './composer.css'

const title = 'Composer un prompt'

const noSource = ''

const selectionTitle = ({ project, worktree }: WorktreeSelection) => `${project.name} · ${worktreeLabel(worktree)}`

function worktreeSources(groups: ProjectGroup[]): ContextSource[] {
  return groups.flatMap(({ project, worktrees }) => worktrees.map(worktree => ({
    projectId: project.id, path: worktree.path, title: `${project.name} · ${worktreeLabel(worktree)}`,
  })))
}

export function Composer({ selection, groups }: { selection?: WorktreeSelection; groups: ProjectGroup[] }) {
  const [open, setOpen] = useState(false)
  useEffect(() => registerCommand({
    id: 'prompts.compose', title, keybinding: 'Ctrl+Alt+Shift+K', run: () => setOpen(true),
  }), [])
  return open && <ComposerDialog selection={selection} groups={groups} close={() => setOpen(false)} />
}

function ComposerDialog({ selection, groups, close }: { selection?: WorktreeSelection; groups: ProjectGroup[]; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const [pane] = useState(terminalStore.activePane)
  const session = pane && agentStore.get(pane)
  const [target, setTarget] = useState(session && !session.exited ? 'current' : 'new')
  const [agent, setAgent] = useState<AgentSession['agent']>('claude-code')
  const [choice, setChoice] = useState<LaunchChoice>()
  const [catalog, setCatalog] = useState<PromptCatalog>()
  const [body, setBody] = useState('')
  const [fields, setFields] = useState<Field[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [paneCwd] = useState(terminalStore.activeCwd)
  const [chosenSource, setChosenSource] = useState<string>()
  // shortcut: l'origine est retenue à l'insertion, pas dans le texte restant ; elle est oubliée quand le champ est vidé ou remplacé.
  const defaultOrigins = useRef(new Set<string>())
  const sources = worktreeSources(groups)
  const recipient = target === 'current'
    ? sources.find(({ path }) => path === paneCwd)
    : selection && { projectId: selection.project.id, path: selection.worktree.path, title: selectionTitle(selection) }
  const source = sources.find(({ path }) => path === (chosenSource ?? recipient?.path)) ?? recipient
  const report = useCallback((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)), [])
  const reload = useCallback(() => window.wu.invoke('prompts:catalog', {}).then(setCatalog), [])

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    editor.current?.focus()
    void reload().catch(report)
    return () => element.close()
  }, [reload, report])

  function selectField(range: [number, number]) {
    editor.current?.focus()
    editor.current?.setSelectionRange(...range)
  }
  function replace(text: string, slots: Field[], keepOrigins = false) {
    if (!keepOrigins) defaultOrigins.current.clear()
    flushSync(() => {
      setBody(text)
      setFields(slots)
      setError('')
    })
    const first = missingField(text, slots, 0)
    if (first) selectField(first)
    else editor.current?.focus()
  }
  function insert(text: string, origin?: string) {
    const el = editor.current
    if (!el) return
    if (origin && !chosenSource) defaultOrigins.current.add(origin)
    const start = el.selectionStart
    const end = el.selectionEnd
    const addition = text + ' '
    if (el.value.length - end + start + addition.length > maxAgentPromptLength) return report('Contexte trop long.')
    flushSync(() => edit(el.value.slice(0, start) + addition + el.value.slice(end), start + addition.length))
    selectField([start + addition.length, start + addition.length])
  }
  function edit(value: string, cursor: number) {
    if (!value.trim()) defaultOrigins.current.clear()
    setFields(editFields(fields, body, value, cursor))
    setBody(value)
  }
  function shape() {
    const text = structure(body)
    const offset = 'Objectif : '.length - body.indexOf(body.trimStart())
    const shifted = fields.map(field => ({ ...field, start: field.start + offset, end: field.end + offset }))
    const suffix = text.indexOf('\n\nContexte :', 'Objectif : '.length + body.trim().length)
    const added = templateFields(text).filter(field => field.start >= suffix || !body.trim())
    replace(text, [...shifted, ...added], true)
  }
  async function send() {
    if (busy) return
    const missing = missingField(body, fields, 0)
    if (missing) {
      selectField(missing)
      return report('Il reste un champ à remplir.')
    }
    const prompt = body.trim()
    if (!prompt) return report('Saisissez un prompt.')
    if (prompt.length > maxAgentPromptLength) return report('Prompt trop long.')
    if ([...defaultOrigins.current].some(path => path !== recipient?.path))
      return report('Le prompt contient un contexte d’un autre worktree que celui du destinataire. Videz-le ou choisissez ce worktree comme source.')
    setBusy(true)
    setError('')
    try {
      if (target === 'current') {
        if (!pane || !session || session.exited || !terminalStore.hasPane(pane)) throw new Error('Session fermée.')
        const safe = prompt.split('\n').map(line => line.replace(/\p{Cc}/gu, ' ')).join('\n')
        await window.wu.invoke('terminal:write', { id: pane, data: `\x1b[200~${safe}\x1b[201~\r` })
        terminalStore.showPane(pane)
      } else {
        if (!selection) throw new Error('Sélectionnez un worktree pour lancer un agent.')
        const cwd = selection.worktree.path
        const label = `${agentLabel[agent]} · ${selectionLabel(selection)}`
        const id = await startAgent(cwd, label, { agent, prompt, choice })
        terminalStore.openAttachedTab(cwd, label, id, true)
      }
      setBody('')
      try {
        await window.wu.invoke('prompts:remember', { body: prompt })
        close()
      } catch {
        report('Prompt envoyé. L’enregistrement dans l’historique a échoué.')
      }
    } catch (cause) {
      report(cause)
    } finally {
      setBusy(false)
    }
  }

  return <dialog ref={dialog} className="composer" aria-label={title} onCancel={event => {
    event.preventDefault()
    if (!busy) close()
  }}>
    <header><h2>{title}</h2><button disabled={busy} onClick={close}>Fermer</button></header>
    <fieldset disabled={busy} className="composer-grid">
      <aside><h3>Modèles</h3>{catalog?.templates.map(t => <button key={t.id} onClick={() =>
        replace(t.body, templateFields(t.body))}>{t.title}</button>)}</aside>
      <section>
        <textarea ref={editor} aria-label="Prompt" placeholder="Décris l’objectif…" rows={6} value={body} maxLength={maxAgentPromptLength}
          onChange={event => edit(event.target.value, event.target.selectionStart)} onKeyDown={event => {
            if (event.key === 'Enter' && event.ctrlKey) {
              event.preventDefault()
              void send()
            }
            if (event.key === 'Tab' && !event.shiftKey) {
              const { selectionStart, selectionEnd } = event.currentTarget
              const from = selectionEnd + Number(selectionStart === selectionEnd && fields.some(field => field.start === selectionEnd && field.end === selectionEnd))
              const range = missingField(body, fields, from)
              if (range) { event.preventDefault(); selectField(range) }
            }
          }} />
        <ComposerContext key={source?.path} source={source} pane={paneCwd === source?.path ? pane : null}
          insert={insert} report={report} />
        <label>Source des contextes <select value={source?.path ?? noSource}
          onChange={event => setChosenSource(event.target.value === recipient?.path ? undefined : event.target.value)}>
          {!source && <option value={noSource}>Aucun worktree</option>}
          {sources.map(({ path, title }) => <option key={path} value={path}>{title}</option>)}
        </select></label>
        <small>Worktree du destinataire : {recipient?.title ?? 'inconnu'}</small>
        {source && source.path !== recipient?.path && <small role="status">Contexte d’un autre worktree : {source.title}</small>}
        <button onClick={shape}>Structurer</button>
        <label>Destinataire <select value={target === 'current' ? 'current' : agent} onChange={event => {
          const value = event.target.value
          setTarget(value === 'current' ? 'current' : 'new')
          setChosenSource(undefined)
          if (value === 'codex' || value === 'claude-code') setAgent(value)
        }}>
          {session && !session.exited && <option value="current">{session.title} · session active</option>}
          <option value="claude-code">Nouveau Claude Code</option><option value="codex">Nouveau Codex</option>
        </select></label>
        {target === 'new' && <ModelChoicePanel agent={agent} text={body} onChange={setChoice} onAgentChange={setAgent} />}
        {catalog && <LibraryPanel catalog={catalog} pane={pane} close={close} reload={reload} report={report}
          restore={text => replace(text, [])} />}
        {error && <p role="alert">{error}</p>}
        <button className="composer-send primary-action" onClick={() => void send()}>Envoyer <kbd>Ctrl Entrée</kbd></button>
      </section>
    </fieldset>
  </dialog>
}

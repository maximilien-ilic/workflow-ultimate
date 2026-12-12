import { Boxes, FolderGit2, FolderOpen, FolderPlus, GitBranchPlus, Sparkles, Terminal } from 'lucide-react'
import { useEffect, useId, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent, type SyntheticEvent } from 'react'
import { iconSize } from '../shell/icon-size'
import { agentLabel } from '../../../shared/agent-label'
import type { AgentSession, PickResult, Project } from '../../../shared/ipc'
import { startAgentTab } from '../agents/agent-store'
import { launchAccount, useAccounts } from '../agents/account-store'
import { AccountSelect } from '../agents/AccountSettings'
import { LaunchSizeSelect, resolveLaunchChoice, type LaunchSize } from '../prompts/launch-size'
import { terminalStore } from '../terminals/terminal-store'
import { ProjectActionsMenu } from './ProjectActionsMenu'
import { WorkspaceLinks, type LinkRequest } from './WorkspaceLinks'
import { selectionLabel, worktreeLabel, type Workspace, type WorktreeSelection } from './workspace'
import type { useProjectPicker } from './use-project-picker'
import './project-sidebar.css'

type Row = {
  key: string
  project: Project
  worktree?: WorktreeSelection['worktree']
  descriptionId?: string
}

function gitStatusLabels(status: WorktreeSelection['worktree']['status']) {
  if (!status) return { compact: '—', description: 'État Git indisponible' }
  const { modified, staged, untracked, ahead, behind } = status
  const changes = [
    modified && [`~${modified}`, `${modified} modifié${modified > 1 ? 's' : ''}`],
    staged && [`+${staged}`, `${staged} indexé${staged > 1 ? 's' : ''}`],
    untracked && [`?${untracked}`, `${untracked} non suivi${untracked > 1 ? 's' : ''}`],
  ].filter((change) => change !== 0)
  const counts = changes.length > 0 ? changes : [['Propre', 'Propre']]
  if (ahead !== null) counts.push([`↑${ahead}`, `${ahead} commit${ahead === 1 ? '' : 's'} d’avance`])
  if (behind !== null) counts.push([`↓${behind}`, `${behind} commit${behind === 1 ? '' : 's'} de retard`])
  return {
    compact: counts.map(([sign]) => sign).join(' '),
    description: counts.map(([, label]) => label).join(', '),
  }
}

export function ProjectSidebar({ workspace, picker, linkRequest, onLinkHandled }: {
  workspace: Workspace
  linkRequest: LinkRequest | null
  onLinkHandled: () => void
  picker: ReturnType<typeof useProjectPicker>
}) {
  const statusId = useId()
  const { groups, selected, select, refresh, error, collapsed, expand } = workspace
  const [focusKey, setFocusKey] = useState<string>()
  const [messages, setMessages] = useState<string[]>([])
  const [creating, setCreating] = useState(false)
  const [launchSize, setLaunchSize] = useState<LaunchSize>('')
  const [account, setAccount] = useState('')
  const accounts = useAccounts()
  const [busy, setBusy] = useState(false)
  const [removal, setRemoval] = useState<{ target: WorktreeSelection; files: number }>()
  const confirmation = useRef<HTMLDialogElement>(null)
  const [projectRemoval, setProjectRemoval] = useState<{ project: Project; taskCount: number }>()
  const projectConfirmation = useRef<HTMLDialogElement>(null)
  const removalOpener = useRef<HTMLButtonElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const focusAddAfterRemoval = useRef(false)
  const rows: Row[] = groups.flatMap(({ project, worktrees }) => [
    { key: project.id, project },
    ...(collapsed.has(project.id)
      ? []
      : worktrees.map((worktree) => ({
          key: worktree.path,
          project,
          worktree,
          descriptionId: `${statusId}-${encodeURIComponent(worktree.path)}`,
        }))),
  ])
  const tabStop = rows.some(({ key }) => key === focusKey) ? focusKey : rows[0]?.key
  const label = selected && selectionLabel(selected)
  const pickerMessages = picker.source === 'sidebar' ? picker.messages : []

  // Le bouton est désactivé pendant une opération ou un scan : le focus attend qu’il soit actif.
  const addDisabled = busy || picker.pending
  useEffect(() => {
    if (addDisabled || !focusAddAfterRemoval.current) return
    focusAddAfterRemoval.current = false
    addButton.current?.focus()
  }, [addDisabled])

  async function run(action: () => Promise<unknown>) {
    setMessages([])
    setBusy(true)
    try {
      await action()
    } catch (cause) {
      setMessages([String(cause)])
    } finally {
      setBusy(false)
    }
  }

  async function report(result: PickResult) {
    setMessages(await picker.offerInit(result.rejected))
    await refresh()
  }

  function onDrop(event: DragEvent) {
    event.preventDefault()
    const paths = [...event.dataTransfer.files].map((file) => window.wu.pathForFile(file)).filter(Boolean)
    void run(async () => {
      const results = await Promise.allSettled(
        paths.map((path) => window.wu.invoke('projects:add', { path })),
      )
      const rejected = results.flatMap((result, index) =>
        result.status === 'rejected' ? [{ path: paths[index] ?? '', reason: String(result.reason) }] : [],
      )
      await report({ added: [], rejected })
    })
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (!(event.target instanceof HTMLElement)) return
    const focusedKey = event.target.getAttribute('data-tree-key')
    const index = rows.findIndex(({ key }) => key === focusedKey)
    const current = rows[index]
    if (!current) return

    let target: Row | undefined
    switch (event.key) {
      case 'ArrowDown':
        target = rows[index + 1]
        break
      case 'ArrowUp':
        target = rows[index - 1]
        break
      case 'Home':
        target = rows[0]
        break
      case 'End':
        target = rows.at(-1)
        break
      case 'ArrowRight':
        if (!current.worktree) {
          if (collapsed.has(current.project.id)) expand(current.project.id, true)
          else if (rows[index + 1]?.worktree) target = rows[index + 1]
        }
        break
      case 'ArrowLeft':
        if (current.worktree) target = rows.find(({ key }) => key === current.project.id)
        else expand(current.project.id, false)
        break
      default:
        return
    }
    event.preventDefault()
    if (target)
      event.currentTarget.querySelector<HTMLElement>(`[data-tree-key="${CSS.escape(target.key)}"]`)?.focus()
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected) return
    const form = new FormData(event.currentTarget)
    const projectId = selected.project.id
    void run(async () => {
      const branch = String(form.get('branch') ?? '').trim()
      const issueNumber = /^#([0-9]+)$/.exec(branch)?.[1]
      const path = issueNumber
        ? await window.wu.invoke('worktrees:createFromIssue', { projectId, issue: Number(issueNumber) })
        : await window.wu.invoke('worktrees:create', { projectId, branch, create: form.has('create') })
      expand(projectId, true)
      select(path)
      setCreating(false)
      await refresh()
    })
  }

  function remove(target: WorktreeSelection, force: boolean) {
    void run(async () => {
      const result = await window.wu.invoke('worktrees:remove', {
        projectId: target.project.id,
        path: target.worktree.path,
        force,
      })
      if (result.removed) {
        closeRemoval(confirmation.current)
        await refresh()
      } else {
        setRemoval({ target, files: result.dirtyFiles })
        confirmation.current?.showModal()
      }
    })
  }

  function removeProject(project: Project, confirmedTaskCount?: number) {
    void run(async () => {
      const { removed, taskCount } = await window.wu.invoke('projects:removeChecked', {
        id: project.id, confirmedTaskCount,
      })
      if (!removed) {
        setProjectRemoval({ project, taskCount })
        if (!projectConfirmation.current?.open) projectConfirmation.current?.showModal()
        return
      }
      closeRemoval(projectConfirmation.current)
      focusAddAfterRemoval.current = true
      await refresh()
    })
  }

  function closeRemoval(dialog: HTMLDialogElement | null) {
    const opener = removalOpener.current
    removalOpener.current = null
    if (!dialog?.open) return
    dialog.close()
    // Le retour du focus doit précéder les prochaines frappes, sans dépendre de l’événement close.
    if (opener?.isConnected) opener.focus()
  }

  function cancelRemoval(event: SyntheticEvent<HTMLDialogElement>) {
    event.preventDefault()
    closeRemoval(event.currentTarget)
  }

  function projectMenu(project: Project, worktree?: WorktreeSelection) {
    return <ProjectActionsMenu name={project.name} busy={busy} onRemove={(opener) => {
      removalOpener.current = opener
      removeProject(project)
    }} onDeleteWorktree={worktree && !worktree.worktree.main ? (opener) => {
      removalOpener.current = opener
      remove(worktree, false)
    } : undefined} />
  }

  function launch(agent: AgentSession['agent']) {
    if (!selected || !label) return
    const cwd = selected.worktree.path
    void run(async () => {
      await startAgentTab(cwd, label, agent, await resolveLaunchChoice(agent, launchSize), launchAccount(account, agent, accounts))
      await refresh()
    })
  }

  return (
    <section aria-label="Projets" onDragOver={(event) => event.preventDefault()} onDrop={onDrop}>
      <header className="project-toolbar">
        <h2>Projets</h2>
        <button ref={addButton} type="button" className="project-icon" disabled={addDisabled} aria-label="Ajouter un dépôt…"
          title="Ajouter un dépôt…" onClick={() => void picker.pick('repo', 'sidebar')}>
          <FolderPlus size={iconSize.medium} aria-hidden="true" />
        </button>
        <button type="button" className="project-icon" disabled={busy || picker.pending} aria-label="Scanner un dossier…"
          title="Scanner un dossier…" onClick={() => void picker.pick('scan', 'sidebar')}>
          <FolderOpen size={iconSize.medium} aria-hidden="true" />
        </button>
        <button type="button" className="project-icon" disabled={busy || picker.pending} aria-label="Nouveau projet…"
          title="Nouveau projet…" onClick={() => picker.setNewOpen(true)}>
          <FolderGit2 size={iconSize.medium} aria-hidden="true" />
        </button>
        {selected && <button type="button" className="project-icon" disabled={busy}
          aria-expanded={creating} aria-label="Créer un worktree…" title="Créer un worktree…"
          onClick={() => setCreating(!creating)}>
          <GitBranchPlus size={iconSize.medium} aria-hidden="true" />
        </button>}
      </header>
      {(error || messages.length > 0 || pickerMessages.length > 0) && (
        <div role="alert">
          {error}
          {[...messages, ...pickerMessages].map((message, index) => (
            <div key={index}>{message}</div>
          ))}
        </div>
      )}
      <div role="tree" aria-label="Projets et worktrees" className="project-tree" onKeyDown={navigate}>
        {rows.map(({ key, project, worktree, descriptionId }) => {
          const status = worktree && gitStatusLabels(worktree.status)
          return <button
            key={key}
            type="button"
            role="treeitem"
            data-tree-key={key}
            tabIndex={key === tabStop ? 0 : -1}
            aria-level={worktree ? 2 : 1}
            aria-describedby={descriptionId}
            aria-expanded={worktree ? undefined : !collapsed.has(project.id)}
            aria-selected={worktree ? worktree.path === selected?.worktree.path : undefined}
            title={worktree?.path ?? project.path}
            onFocus={() => setFocusKey(key)}
            onClick={() => (worktree ? select(worktree.path) : expand(project.id, collapsed.has(project.id)))}
          >
            {worktree && status ? (
              <>
                <span>{worktreeLabel(worktree)}</span>
                <small title={status.description} aria-hidden="true">{status.compact}</small>
                <span id={descriptionId} hidden>{status.description}</span>
              </>
            ) : (
              <strong>
                <span aria-hidden="true">{collapsed.has(project.id) ? '▸' : '▾'}</span> {project.name}
              </strong>
            )}
          </button>
        })}
      </div>
      {!rows.length && (
        <>
          <p>Aucun projet.</p>
          <p className="project-drop-hint">Ou déposez un dossier ici.</p>
        </>
      )}
      {groups.map(
        ({ project, worktrees, error }) =>
          worktrees.length === 0 && (
            <div key={project.id}>
              {error && (
                <p role="alert">
                  {project.name} · {error}
                </p>
              )}
              {projectMenu(project)}
            </div>
          ),
      )}
      {selected && label && (
        <div className="project-actions" aria-label={`Actions pour ${label}`}>
          <button type="button" className="project-icon" aria-label={`Terminal dans ${label}`}
            title="Nouveau terminal" onClick={() => {
              terminalStore.openTab(selected.worktree.path, label)
              void refresh()
            }}>
            <Terminal size={iconSize.medium} aria-hidden="true" />
          </button>
          <button type="button" className="project-icon" disabled={busy}
            aria-label={`${agentLabel['claude-code']} dans ${label}`} title={agentLabel['claude-code']}
            onClick={() => launch('claude-code')}>
            <Sparkles size={iconSize.medium} aria-hidden="true" />
          </button>
          <button type="button" className="project-icon" disabled={busy}
            aria-label={`${agentLabel.codex} dans ${label}`} title={agentLabel.codex}
            onClick={() => launch('codex')}>
            <Boxes size={iconSize.medium} aria-hidden="true" />
          </button>
          <LaunchSizeSelect value={launchSize} onChange={setLaunchSize} disabled={busy} />
          <AccountSelect value={account} onChange={setAccount} disabled={busy} />
          <WorkspaceLinks key={selected.worktree.path} projectId={selected.project.id} path={selected.worktree.path} request={linkRequest} onHandled={onLinkHandled} />
          {projectMenu(selected.project, selected)}
          {creating && (
            <form onSubmit={create}>
              <label>
                Branche ou ticket GitHub <input name="branch" autoFocus required maxLength={200} placeholder="feature/… ou #12" />
              </label>
              <label>
                <input type="checkbox" name="create" defaultChecked /> Créer la branche (nom saisi)
              </label>
              <button type="submit" disabled={busy}>
                Créer
              </button>
            </form>
          )}
        </div>
      )}
      <dialog
        ref={projectConfirmation}
        aria-label={`Retirer le projet ${projectRemoval?.project.name ?? ''}`}
        onCancel={cancelRemoval}
      >
        {projectRemoval && <p>
          {projectRemoval.taskCount === 1
            ? 'La tâche de ce projet sera supprimée.'
            : `Les ${projectRemoval.taskCount} tâches de ce projet seront supprimées.`}
        </p>}
        {messages.length > 0 && <p role="alert">{messages.join('\n')}</p>}
        <button type="button" autoFocus onClick={() => closeRemoval(projectConfirmation.current)}>
          Annuler
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => projectRemoval && removeProject(projectRemoval.project, projectRemoval.taskCount)}
        >
          Retirer le projet et ses tâches
        </button>
      </dialog>
      <dialog ref={confirmation} aria-label="Supprimer le worktree" onCancel={cancelRemoval}>
        <p>{removal?.files} fichier(s) avec des changements seront perdus.</p>
        {messages.length > 0 && <p role="alert">{messages.join('\n')}</p>}
        <button type="button" onClick={() => closeRemoval(confirmation.current)}>
          Annuler
        </button>{' '}
        <button type="button" disabled={busy} onClick={() => removal && remove(removal.target, true)}>
          Supprimer et perdre les modifications
        </button>
      </dialog>
    </section>
  )
}

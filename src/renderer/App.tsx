import { Memory } from './modules/memory/Memory'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { Composer } from './modules/prompts/Composer'
import { ProjectSidebar } from './modules/projects/ProjectSidebar'
import { OrcaImportDialog } from './modules/projects/OrcaImportDialog'
import { useWorkspace, workspaceChoices } from './modules/projects/workspace'
import { ShellLayout, type WorkspacePage } from './modules/shell/ShellLayout'
import { AgentLaunchCommands } from './modules/agents/AgentLaunchCommands'
import { AgentOverview } from './modules/agents/AgentOverview'
import { AgentSidebar } from './modules/agents/AgentSidebar'
import { ThemeWorkspace } from './modules/shell/ThemeEditor'
import { agentStore } from './modules/agents/agent-store'
import { PullRequestPanel } from './modules/review/PullRequestPanel'
import { ReviewView } from './modules/review/ReviewView'
import { TerminalArea } from './modules/terminals/TerminalArea'
import { terminalStore } from './modules/terminals/terminal-store'
import { ProjectPicker } from './modules/projects/ProjectPicker'
import { TaskBoard } from './modules/orchestration/TaskBoard'
import { registerCommand } from './modules/palette/commands'

import { useProjectPicker } from './modules/projects/use-project-picker'
import { Home } from './modules/shell/Home'
import { useSettings } from './modules/shell/use-settings'

const CityWorkspace = lazy(() => import('./modules/city/CityWorkspace'))

export function App() {
  const shellSettings = useSettings()
  const { select: selectWorktree, ...workspaceState } = useWorkspace()
  const [taskFocus, setTaskFocus] = useState<{ projectId: string; id: number } | null>(null)
  const selectAndClearTaskFocus = useCallback((path: string, key?: string) => {
    selectWorktree(path, key)
    setTaskFocus(null)
  }, [selectWorktree])
  const workspace = { ...workspaceState, select: selectAndClearTaskFocus }
  const [page, setPage] = useState<WorkspacePage>('atelier')
  const [explicitHome, setExplicitHome] = useState(false)
  const showPage = useCallback((next: WorkspacePage) => {
    if (next !== 'tasks') setTaskFocus(null)
    setExplicitHome(false)
    setPage(next)
  }, [])
  const showAtelier = useCallback(() => showPage('atelier'), [showPage])
  useEffect(() => registerCommand({
    id: 'shell.home',
    title: 'Ouvrir l’accueil',
    run() {
      showAtelier()
      setExplicitHome(true)
    },
  }), [showAtelier])
  const homeOpen = page === 'atelier' && explicitHome
  useEffect(() => {
    if (!homeOpen) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return
      event.preventDefault()
      const pane = terminalStore.activePane()
      if (pane) terminalStore.showPane(pane)
      else showAtelier()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [homeOpen, showAtelier])
  const showTasks = useCallback(() => setPage('tasks'), [])
  const showCity = useCallback(() => showPage('city'), [showPage])
  useEffect(() => registerCommand({ id: 'city.open', title: 'Ouvrir la ville', run: showCity }), [showCity])
  useEffect(() => registerCommand({ id: 'memory.open', title: 'Ouvrir la mémoire', run: () => showPage('memory') }), [showPage])
  const showThemes = useCallback(() => showPage('themes'), [showPage])
  useEffect(() => {
    let previousRequest = terminalStore.get().focusRequest
    const unsubscribe = terminalStore.subscribe(() => {
      const { focusRequest } = terminalStore.get()
      if (focusRequest === previousRequest) return
      previousRequest = focusRequest
      showAtelier()
    })
    return () => { unsubscribe() }
  }, [showAtelier])
  const { refresh } = workspace
  const picker = useProjectPicker(refresh)
  useEffect(() => window.wu.onTaskAgentStarted(() => void refresh()), [refresh])
  const selection = workspace.selected
  const { expand, groups, select } = workspace
  const showReview = useCallback((terminalCwd?: string) => {
    if (terminalCwd && groups.some(({ worktrees }) => worktrees.some(({ path }) => path === terminalCwd))) {
      select(terminalCwd)
    }
    showPage('diff')
  }, [groups, select, showPage])
  const discoverCommands = useCallback(async () => {
    const targets = workspaceChoices(groups).map(({ key, path, projectId, title }) => ({
      id: encodeURIComponent(key),
      title,
      run() {
        expand(projectId, true)
        select(path, key)
      },
    }))
    const sessions = agentStore.openPanes().map(([terminalId, info]) => ({
      id: `session:${terminalId}`,
      title: info.title,
      run: () => terminalStore.showPane(terminalId),
    }))
    const projects = await window.wu.invoke('projects:list', {})
    const results = await Promise.all(projects.map(async (project) => {
      const tasks = await window.wu.invoke('tasks:list', { projectId: project.id }).catch(() => [])
      return tasks.map(({ title, id }) => ({
        id: `task-${id}`,
        title: `${title} · ${project.name}`,
        run() {
          const group = groups.find(({ project: candidate }) => candidate.id === project.id)
          const worktree = selection?.project.id === project.id
            ? selection.worktree
            : group?.worktrees.find(({ main }) => main) ?? group?.worktrees[0]
          if (worktree) select(worktree.path)
          setTaskFocus({ projectId: project.id, id })
        },
      }))
    }))
    return [...targets, ...sessions, ...results.flat()]
  }, [expand, groups, select, selection])
  const boardProject = taskFocus?.projectId ?? selection?.project.id
  // Le premier ajustement du PTY doit connaître la largeur du panneau restauré.
  const terminalLayoutReady = workspace.ready && (shellSettings.ready || Boolean(shellSettings.error))
  const home = terminalLayoutReady && page === 'atelier' && (
    <Home picker={picker} workspace={workspace} keybindings={shellSettings.settings.keybindings}
      explicit={homeOpen} onAtelier={showAtelier} />
  )
  return (
    <ShellLayout
      settingsState={shellSettings}
      page={page}
      selection={selection}
      showAtelier={showAtelier}
      discoverCommands={discoverCommands}
      notice={picker.source === 'atelier' && picker.messages.length > 0 &&
        <p className="shell-error" role="alert">{picker.messages.join(' · ')}</p>}
      leftPanel={<><ProjectSidebar workspace={workspace} picker={picker} /><AgentSidebar /></>}
      rightPanel={page !== 'memory' && page !== 'city' && selection && (
        <PullRequestPanel
          key={`${selection.project.id}:${selection.worktree.path}`}
          projectId={selection.project.id}
          worktreePath={selection.worktree.path}
          branch={selection.worktree.branch}
        />
      )}
    >
      <Composer selection={selection} />
      <ProjectPicker workspace={workspace} />
      {homeOpen && home}
      <div className="atelier-workspace" hidden={page !== 'atelier' || homeOpen}>
        {terminalLayoutReady && <TerminalArea selection={selection} groups={groups}
          opacity={shellSettings.appearance.terminalOpacity} visible={page === 'atelier' && !homeOpen} emptyState={homeOpen ? null : home} />}
        <AgentLaunchCommands selection={selection} refresh={refresh} />
      </div>
      <ReviewView active={page === 'diff'} onOpen={showReview} onClose={showAtelier}
        projectId={selection?.project.id} worktreePath={selection?.worktree.path} />
      <TaskBoard key={boardProject} active={page === 'tasks'} onOpen={showTasks} projectId={boardProject}
        focusRequest={taskFocus} onClose={showAtelier} />
      {page === 'memory' && <Memory key={selection?.project.id} projectId={selection?.project.id} />}
      {page === 'city' && (
        <Suspense fallback={<p role="status">Chargement de la ville…</p>}>
          <CityWorkspace targets={workspace.targets} appearance={shellSettings.appearance} />
        </Suspense>
      )}
      <ThemeWorkspace active={page === 'themes'} onOpen={showThemes} appearance={shellSettings.appearance}
        onAppearanceChange={shellSettings.updateAppearance} />
      <AgentOverview />
      <OrcaImportDialog select={workspace.select} refresh={workspace.refresh} />
    </ShellLayout>
  )
}

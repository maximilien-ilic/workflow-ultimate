import { Memory } from './modules/memory/Memory'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { KnowledgeMap } from './modules/knowledge/KnowledgeMap'
import { Composer } from './modules/prompts/Composer'
import { ProjectSidebar } from './modules/projects/ProjectSidebar'
import type { LinkRequest } from './modules/projects/WorkspaceLinks'
import { ipcMessage } from './modules/projects/ipc-message'
import { linkLabel } from '../shared/workspace-link'
import { OrcaImportDialog } from './modules/projects/OrcaImportDialog'
import { ProjectCleanup } from './modules/projects/ProjectCleanup'
import { ProjectAudit } from './modules/projects/ProjectAudit'
import { ProjectInit } from './modules/projects/ProjectInit'
import { ProjectNew } from './modules/projects/ProjectNew'
import { ProjectTemplate } from './modules/projects/ProjectTemplate'
import { linkChoices, useWorkspace, workspaceChoices, worktreeChoices } from './modules/projects/workspace'
import { ShellLayout, type WorkspacePage } from './modules/shell/ShellLayout'
import { AgentLaunchCommands } from './modules/agents/AgentLaunchCommands'
import { AgentOverview } from './modules/agents/AgentOverview'
import { ScheduleHistory } from './modules/agents/ScheduleHistory'
import { BrowserView } from './modules/browser/BrowserView'
import { browserStore } from './modules/browser/browser-store'
import { AgentSidebar } from './modules/agents/AgentSidebar'
import { ThemeWorkspace } from './modules/shell/ThemeEditor'
import { agentStore, startAgent } from './modules/agents/agent-store'
import { agentLabel } from '../shared/agent-label'
import type { SessionHit } from '../shared/ipc'
import { PullRequestPanel } from './modules/review/PullRequestPanel'
import { ReviewView } from './modules/review/ReviewView'
import { TerminalArea } from './modules/terminals/TerminalArea'
import { terminalStore } from './modules/terminals/terminal-store'
import { AwaySummaryCard } from './modules/agents/AwaySummaryCard'
import { ProjectPicker } from './modules/projects/ProjectPicker'
import { Mission } from './modules/orchestration/Mission'
import { TaskBoard } from './modules/orchestration/TaskBoard'
import { registerCommand } from './modules/palette/commands'
import { sessionHitCommands } from './modules/palette/session-hits'

import { useProjectPicker } from './modules/projects/use-project-picker'
import { Home } from './modules/shell/Home'
import { useFocusMode } from './modules/shell/use-focus-mode'
import { useSettings } from './modules/shell/use-settings'

const SESSION_UNAVAILABLE = 'Cette session est introuvable ou ne peut pas être reprise.'
const CityWorkspace = lazy(() => import('./modules/city/CityWorkspace'))

export function App() {
  const shellSettings = useSettings()
  const { select: selectWorktree, ...workspaceState } = useWorkspace()
  const [linkRequest, setLinkRequest] = useState<LinkRequest | null>(null)
  const clearLinkRequest = useCallback(() => setLinkRequest(null), [])
  const [taskFocus, setTaskFocus] = useState<{ projectId: string; id: number } | null>(null)
  const selectAndClearTaskFocus = useCallback((path: string, key?: string) => {
    selectWorktree(path, key)
    setTaskFocus(null)
  }, [selectWorktree])
  const workspace = { ...workspaceState, select: selectAndClearTaskFocus }
  const [page, setPage] = useState<WorkspacePage>('atelier')
  const [explicitHome, setExplicitHome] = useState(false)
  const [sessionError, setSessionError] = useState<string | null>(null)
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
  const { focused: focusMode, leave: leaveFocusMode } = useFocusMode({ canFocus: page === 'atelier' && !homeOpen, showAtelier })
  const showTasks = useCallback(() => setPage('tasks'), [])
  const showCity = useCallback(() => showPage('city'), [showPage])
  useEffect(() => registerCommand({ id: 'city.open', title: 'Ouvrir la ville', run: showCity }), [showCity])
  useEffect(() => registerCommand({ id: 'orchestration.mission', title: 'Ouvrir la mission', run: () => showPage('mission') }), [showPage])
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
  const showBrowser = useCallback(() => showPage('browser'), [showPage])
  // Serveur local vu dans un terminal : ouvert dans le navigateur intégré du worktree, sinon dans celui du système.
  const openLocalUrl = useCallback((cwd: string, url: string) => {
    const project = groups.find(({ worktrees }) => worktrees.some(({ path }) => path === cwd))?.project
    if (!project) return void window.wu.invoke('shell:openUrl', { url })
    select(cwd)
    browserStore.open(cwd, project.id, url)
    showBrowser()
  }, [groups, select, showBrowser])
  const discoverCommands = useCallback(async () => {
    const links = await window.wu.invoke('worktrees:links', {})
    const targets = [...workspaceChoices(groups), ...linkChoices(groups, links)].map(({ id, key, path, projectId, title }) => ({
      id: encodeURIComponent(id ?? key),
      title,
      run() {
        expand(projectId, true)
        select(path, key)
      },
    }))
    const request = (path: string, form: boolean) => setLinkRequest((last) => ({ path, form, id: (last?.id ?? 0) + 1 }))
    const linkForms = worktreeChoices(groups).map(({ key, path, projectId, title }) => ({
      id: `link-form:${encodeURIComponent(key)}`,
      title: `${title} · Lier une PR ou une issue`,
      run() {
        expand(projectId, true)
        select(path, key)
        request(path, true)
      },
    }))
    const unlinks = links.flatMap(({ worktreePath, url, projectId }) => {
      const choice = worktreeChoices(groups).find(({ path }) => path === worktreePath)
      if (!choice) return []
      return [{
        id: `unlink:${encodeURIComponent(`${worktreePath}:${url}`)}`,
        title: `${choice.title} · Délier ${linkLabel(url)}`,
        async run() {
          try {
            await window.wu.invoke('worktrees:unlink', { projectId, path: worktreePath, url })
            request(worktreePath, false)
          } catch (cause) {
            setSessionError(ipcMessage(cause))
          }
        },
      }]
    })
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
    return [...targets, ...linkForms, ...unlinks, ...sessions, ...results.flat()]
  }, [expand, groups, select, selection])
  const openSessionHit = useCallback(async (hit: SessionHit) => {
    if (hit.source === 'terminal') return terminalStore.showPane(hit.id)
    const open = agentStore.openPanes().find(([, info]) => info.sessionId === hit.sessionId)
    if (open) return terminalStore.showPane(open[0])
    const [session] = await window.wu.invoke('agents:resumable', { sessionId: hit.sessionId })
    if (!session) throw new Error(SESSION_UNAVAILABLE)
    const title = `${agentLabel[session.agent]} · ${hit.project}`
    const terminalId = await startAgent(session.cwd, title, { agent: session.agent, resumeOf: session.id })
    terminalStore.openAttachedTab(session.cwd, title, terminalId, true)
  }, [])
  const searchSessions = useCallback(async (query: string) => {
    const { hits, unavailable } = await window.wu.invoke('palette:searchSessions', { query })
    const commands = sessionHitCommands(hits, (hit) => {
      setSessionError(null)
      openSessionHit(hit).catch((error: Error) => setSessionError(error.message))
    })
    return unavailable
      ? { commands, message: 'ripgrep (rg) est introuvable : installez-le (pacman -S ripgrep) pour chercher dans les sessions.' }
      : { commands }
  }, [openSessionHit])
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
      focusMode={focusMode}
      onLeaveFocusMode={leaveFocusMode}
      selection={selection}
      showAtelier={showAtelier}
      discoverCommands={discoverCommands}
      searchSessions={searchSessions}
      notice={<>
        {picker.source === 'atelier' && picker.messages.length > 0 &&
          <p className="shell-error" role="alert">{picker.messages.join(' · ')}</p>}
        <ProjectTemplate project={selection?.project} select={workspace.select} refresh={workspace.refresh}
          focusMode={focusMode} leaveFocusMode={leaveFocusMode} />
        {sessionError && <p className="shell-error" role="alert">{sessionError}</p>}
      </>}
      leftPanel={<><ProjectSidebar workspace={workspace} picker={picker} linkRequest={linkRequest} onLinkHandled={clearLinkRequest} /><AgentSidebar /></>}
      rightPanel={page !== 'memory' && page !== 'city' && selection && (
        <PullRequestPanel
          key={`${selection.project.id}:${selection.worktree.path}`}
          projectId={selection.project.id}
          worktreePath={selection.worktree.path}
          branch={selection.worktree.branch}
        />
      )}
    >
      <Composer selection={selection} groups={groups} />
      <ProjectPicker workspace={workspace} />
      <AwaySummaryCard />
      {homeOpen && home}
      <div className="atelier-workspace" hidden={page !== 'atelier' || homeOpen}>
        {terminalLayoutReady && <TerminalArea selection={selection} groups={groups}
          opacity={shellSettings.appearance.terminalOpacity}
          ligatures={shellSettings.appearance.ligatures} visible={page === 'atelier' && !homeOpen} emptyState={homeOpen ? null : home}
          onOpenLocalUrl={openLocalUrl} />}
        <AgentLaunchCommands selection={selection} refresh={refresh} />
      </div>
      <ReviewView active={page === 'diff'} onOpen={showReview} onClose={showAtelier}
        projectId={selection?.project.id} worktreePath={selection?.worktree.path} />
      <BrowserView active={page === 'browser'} onOpen={showBrowser} selection={selection} groups={groups} />
      <TaskBoard key={boardProject} active={page === 'tasks'} onOpen={showTasks} projectId={boardProject}
        focusRequest={taskFocus} />
      {page === 'mission' && <Mission key={`mission:${selection?.project.id ?? ''}`} projectId={selection?.project.id} />}
      {page === 'memory' && <Memory key={`memory:${selection?.project.id ?? ''}`} projectId={selection?.project.id} />}
      {page === 'city' && (
        <Suspense fallback={<p role="status">Chargement de la ville…</p>}>
          <CityWorkspace targets={workspace.targets} appearance={shellSettings.appearance} />
        </Suspense>
      )}
      <ThemeWorkspace active={page === 'themes'} onOpen={showThemes} appearance={shellSettings.appearance}
        onAppearanceChange={shellSettings.updateAppearance} />
      <AgentOverview />
      <ScheduleHistory />
      <KnowledgeMap projectId={selection?.project.id} />
      <ProjectAudit project={selection?.project} select={workspace.select} refresh={workspace.refresh} />
      <ProjectCleanup project={selection?.project} refresh={workspace.refresh} />
      <OrcaImportDialog select={workspace.select} refresh={workspace.refresh} />
      <ProjectInit key={picker.offer?.path} offer={picker.offer} dismiss={picker.dismissOffer} select={workspace.select} refresh={workspace.refresh} />
      <ProjectNew open={picker.newOpen} setOpen={picker.setNewOpen} select={workspace.select} refresh={workspace.refresh} />
    </ShellLayout>
  )
}

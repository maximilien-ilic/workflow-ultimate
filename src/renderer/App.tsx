import { useCallback, useEffect, useState } from 'react'
import type { AppInfo } from '../shared/ipc'
import { ProjectSidebar } from './modules/projects/ProjectSidebar'
import { OrcaImportDialog } from './modules/projects/OrcaImportDialog'
import { useWorkspace, workspaceChoices } from './modules/projects/workspace'
import { ShellLayout } from './modules/shell/ShellLayout'
import { AgentLaunchCommands } from './modules/agents/AgentLaunchCommands'
import { AgentOverview } from './modules/agents/AgentOverview'
import { agentStore } from './modules/agents/agent-store'
import { PullRequestPanel } from './modules/review/PullRequestPanel'
import { ReviewView } from './modules/review/ReviewView'
import { TerminalArea } from './modules/terminals/TerminalArea'
import { terminalStore } from './modules/terminals/terminal-store'
import { ProjectPicker } from './modules/projects/ProjectPicker'
import { TaskBoard } from './modules/orchestration/TaskBoard'

export function App() {
  const workspace = useWorkspace()
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    window.wu.invoke('app:info', {}).then(setInfo, (e: unknown) => setError(String(e)))
  }, [])
  const { refresh } = workspace
  useEffect(() => window.wu.onTaskAgentStarted(() => void refresh()), [refresh])
  const selection = workspace.selected
  const { expand, groups, select } = workspace
  const [taskFocus, setTaskFocus] = useState<{ projectId: string; id: number } | null>(null)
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
  return (
    <ShellLayout
      discoverCommands={discoverCommands}
      leftPanel={<ProjectSidebar workspace={workspace} />}
      rightPanel={selection && (
        <PullRequestPanel
          key={`${selection.project.id}:${selection.worktree.path}`}
          projectId={selection.project.id}
          worktreePath={selection.worktree.path}
          branch={selection.worktree.branch}
        />
      )}
    >
      <ProjectPicker workspace={workspace} />
      <main>
        <h1>Workflow Ultimate</h1>
        {error ? (
          <p role="alert">Impossible de joindre le processus principal : {error}</p>
        ) : (
          <p>{info ? `v${info.version} · Electron ${info.electron} · Node ${info.node}` : 'Chargement…'}</p>
        )}
        <TerminalArea selection={selection} />
        <AgentLaunchCommands selection={selection} refresh={refresh} />
        <AgentOverview />
        <TaskBoard key={boardProject} projectId={boardProject} focusRequest={taskFocus} onClose={() => setTaskFocus(null)} />
        <ReviewView projectId={selection?.project.id} worktreePath={selection?.worktree.path} />
        <OrcaImportDialog select={workspace.select} refresh={workspace.refresh} />
      </main>
    </ShellLayout>
  )
}

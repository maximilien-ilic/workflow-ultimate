import { useCallback, useEffect, useRef, useState } from 'react'
import { linkLabel } from '../../../shared/workspace-link'
import type { GitStatus, Project, Worktree, WorkspaceLink } from '../../../shared/ipc'

export type WorktreeSummary = Worktree & { status: GitStatus | null }
export type ProjectGroup = { project: Project; worktrees: WorktreeSummary[]; error?: string }
export type WorktreeSelection = { project: Project; worktree: WorktreeSummary }

export function worktreeLabel(worktree: WorktreeSummary): string {
  return (
    worktree.status?.branch ??
    worktree.branch ??
    (worktree.status?.shortSha ? `HEAD ${worktree.status.shortSha}` : 'HEAD détachée')
  )
}

export function selectionLabel({ project, worktree }: WorktreeSelection): string {
  return worktree.main ? project.name : worktreeLabel(worktree)
}

const recentKey = 'wu.workspace-recents'
const worktreePrefix = 'worktree:'
const projectPrefix = 'project:'
const statusIntervalMs = 2_000

export type WorkspaceChoice = { id?: string; key: string; title: string; projectId: string; path: string }

export function workspaceChoices(groups: ProjectGroup[]): WorkspaceChoice[] {
  return groups.flatMap(({ project, worktrees }) => {
    const main = worktrees.find((worktree) => worktree.main) ?? worktrees[0]
    if (!main) return []
    return [
      { key: `${projectPrefix}${project.id}`, title: project.name, projectId: project.id, path: main.path },
      ...worktrees.map((worktree) => ({
        key: `${worktreePrefix}${worktree.path}`,
        title: `${project.name} · ${worktreeLabel(worktree)}`,
        projectId: project.id,
        path: worktree.path,
      })),
    ]
  })
}

export function worktreeChoices(groups: ProjectGroup[]): WorkspaceChoice[] {
  return workspaceChoices(groups).filter(({ key }) => key.startsWith(worktreePrefix))
}

// Une entrée de palette par lien : l'URL ou `dépôt#numéro` retrouve le workspace. La clé reste celle du worktree.
export function linkChoices(groups: ProjectGroup[], links: WorkspaceLink[]): WorkspaceChoice[] {
  const choices = new Map(workspaceChoices(groups).map((choice) => [choice.key, choice]))
  return links.flatMap(({ worktreePath, url }) => {
    const choice = choices.get(`${worktreePrefix}${worktreePath}`)
    if (!choice) return []
    return [{ ...choice, id: `link:${worktreePath}:${url}`, title: `${choice.title} · ${linkLabel(url)} · ${url}` }]
  })
}

function recentWorktree(groups: ProjectGroup[], key = ''): string | undefined {
  if (key.startsWith(worktreePrefix)) return key.slice(worktreePrefix.length)
  if (!key.startsWith(projectPrefix)) return undefined
  const group = groups.find(({ project }) => project.id === key.slice(projectPrefix.length))
  return (group?.worktrees.find(({ main }) => main) ?? group?.worktrees[0])?.path
}

function readRecent(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(recentKey) ?? '[]')
    if (Array.isArray(stored))
      return stored.filter((key): key is string => typeof key === 'string').slice(0, 100)
  } catch {
    // Un profil sans stockage local reste utilisable.
  }
  return []
}

export function useWorkspace({ followSelection = false } = {}) {
  const [groups, setGroups] = useState<ProjectGroup[]>([])
  const [ready, setReady] = useState(false)
  const [path, setPath] = useState<string>()
  const [recent, setRecent] = useState(readRecent)
  const [collapsed, setCollapsed] = useState(new Set<string>())
  const [error, setError] = useState('')
  const select = useCallback((path: string, key = `worktree:${path}`) => {
    setPath(path)
    setRecent((previous) => [key, ...previous.filter((entry) => entry !== key)].slice(0, 100))
  }, [])

  useEffect(() => {
    if (followSelection) return
    try {
      localStorage.setItem(recentKey, JSON.stringify(recent))
    } catch {
      // Le classement reste accessible tant que la fenêtre est ouverte.
    }
  }, [followSelection, recent])

  useEffect(() => {
    if (!followSelection) return
    const sync = () => setRecent(readRecent())
    const onStorage = (event: StorageEvent) => {
      if (event.key === recentKey || event.key === null) sync()
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener('focus', sync)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('focus', sync)
    }
  }, [followSelection])

  const expand = useCallback((id: string, expanded: boolean) => {
    setCollapsed((previous) => {
      const next = new Set(previous)
      if (expanded) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const revision = useRef(0)
  const refreshing = useRef(0)
  const invalidate = useCallback(() => {
    revision.current++
  }, [])

  const refresh = useCallback(async () => {
    const request = ++revision.current
    refreshing.current++
    try {
      const projects = await window.wu.invoke('projects:list', {})
      const next = await Promise.all(
        projects.map(async (project): Promise<ProjectGroup> => {
          try {
            const worktrees = await window.wu.invoke('worktrees:snapshot', { projectId: project.id })
            return { project, worktrees }
          } catch (error) {
            return { project, worktrees: [], error: String(error) }
          }
        }),
      )
      if (request === revision.current) {
        setGroups(next)
        setError('')
      }
    } catch (error) {
      if (request === revision.current) setError(String(error))
    } finally {
      if (request === revision.current) setReady(true)
      refreshing.current--
    }
  }, [])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onFocus = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (refreshing.current === 0) void refresh()
      }, 200)
    }
    onFocus()
    window.addEventListener('focus', onFocus)
    return () => {
      invalidate()
      clearTimeout(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [invalidate, refresh])

  const targets = groups.flatMap(({ project, worktrees }) =>
    worktrees.map((worktree) => ({ project, worktree })),
  )
  const activePath = path ?? recentWorktree(groups, recent[0])
  // Le lanceur ne doit pas envoyer un prompt ailleurs si sa cible récente a disparu.
  const defaultTarget = followSelection && recent.length > 0 ? undefined : targets[0]
  const selected = targets.find(({ worktree }) => worktree.path === activePath) ?? defaultTarget
  const projectId = selected?.project.id
  const polling = useRef(false)
  useEffect(() => {
    if (!projectId) return
    let cancelled = false

    async function poll(projectId: string) {
      if (document.hidden || polling.current || refreshing.current > 0) return
      polling.current = true
      const request = revision.current
      try {
        const worktrees = await window.wu.invoke('worktrees:snapshot', { projectId })
        if (cancelled || request !== revision.current) return
        setGroups((previous) => replaceWorktreeSnapshot(previous, projectId, worktrees))
      } catch {
        // Un échec transitoire laisse le dernier état affiché jusqu'au prochain passage.
      } finally {
        polling.current = false
      }
    }

    const timer = window.setInterval(() => void poll(projectId), statusIntervalMs)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [projectId])

  return { groups, targets, selected, select, refresh, ready, error, recent, collapsed, expand }
}

function sameGitStatus(left: GitStatus | null, right: GitStatus | null): boolean {
  if (left === right) return true
  return left !== null && right !== null &&
    left.branch === right.branch &&
    left.shortSha === right.shortSha &&
    left.modified === right.modified &&
    left.staged === right.staged &&
    left.untracked === right.untracked &&
    left.ahead === right.ahead &&
    left.behind === right.behind
}

function snapshotBranch(worktree: WorktreeSummary): string | null {
  return worktree.status ? worktree.status.branch : worktree.branch
}

export function replaceWorktreeSnapshot(
  groups: ProjectGroup[], projectId: string, worktrees: WorktreeSummary[],
): ProjectGroup[] {
  const index = groups.findIndex(({ project }) => project.id === projectId)
  const group = groups[index]
  if (!group) return groups

  // L’IPC crée de nouveaux objets à chaque relevé, même quand Git n’a rien de neuf.
  const unchanged = group.worktrees.length === worktrees.length &&
    group.worktrees.every((previous, index) => {
      const next = worktrees[index]!
      return previous.path === next.path &&
        previous.main === next.main &&
        previous.branch === snapshotBranch(next) &&
        sameGitStatus(previous.status, next.status)
    })
  if (unchanged) return groups

  return groups.with(index, {
    ...group,
    worktrees: worktrees.map((worktree) => ({ ...worktree, branch: snapshotBranch(worktree) })),
  })
}

export type Workspace = ReturnType<typeof useWorkspace>

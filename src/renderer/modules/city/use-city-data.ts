import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import type { WorktreePrState } from '../../../shared/ipc'
import { agentStore } from '../agents/agent-store'
import { worktreeLabel, type WorktreeSelection } from '../projects/workspace'
import { terminalStore } from '../terminals/terminal-store'
import type { CityAgent } from './city-data'

const prRefreshInterval = 60_000

function useCityAgents() {
  const [agents, setAgents] = useState<CityAgent[]>([])

  useEffect(() => {
    let closed = false
    let reading = false
    let requested = false

    async function refresh() {
      requested = true
      if (reading || closed || document.hidden) return
      reading = true
      try {
        while (requested && !closed && !document.hidden) {
          requested = false
          const sessions = await window.wu.invoke('agents:list', {})
          if (closed || document.hidden) return
          const tasks = await window.wu
            .invoke('tasks:sessionTitles', {
              sessionIds: sessions.map(({ id }) => id),
            })
            .catch((): Record<string, string> => ({}))
          if (closed || document.hidden) return
          // Les sessions arrêtées peuvent garder un volet restauré dans l’atelier.
          const openPanes = new Map(agentStore.openPanes().map(([pane, { sessionId }]) => [sessionId, pane]))
          setAgents(
            sessions.map((session) => ({
              session: {
                ...session,
                terminalId:
                  session.terminalId && terminalStore.hasPane(session.terminalId)
                    ? session.terminalId
                    : (openPanes.get(session.id) ?? null),
              },
              task: tasks[session.id],
            })),
          )
        }
      } catch (error) {
        if (!closed) console.warn('Lecture des sessions de la ville impossible', error)
      } finally {
        reading = false
      }
    }

    const request = () => {
      void refresh()
    }
    const stop = [
      agentStore.subscribe(request),
      terminalStore.subscribe(request),
      window.wu.onAgentEvent(request),
      window.wu.onTasksChanged(request),
    ]
    document.addEventListener('visibilitychange', request)
    request()
    return () => {
      closed = true
      for (const unsubscribe of stop) unsubscribe()
      document.removeEventListener('visibilitychange', request)
    }
  }, [])

  return agents
}

function prKey({ project, worktree }: WorktreeSelection) {
  return JSON.stringify([project.id, worktree.path, worktree.branch])
}

function useCityPullRequests(targets: WorktreeSelection[]) {
  const [pullRequests, setPullRequests] = useState<Map<string, WorktreePrState>>(() => new Map())
  const getTargets = useEffectEvent(() => targets)
  const inventory = JSON.stringify(
    targets
      .filter(({ worktree }) => worktree.branch)
      .map(prKey)
      .sort(),
  )

  useEffect(() => {
    let closed = false
    let reading = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function poll() {
      clearTimeout(timer)
      if (reading || closed || document.hidden) return
      reading = true
      try {
        const next = new Map<string, WorktreePrState>()
        for (const target of getTargets()) {
          if (closed || document.hidden) return
          if (!target.worktree.branch) continue
          const state = await window.wu
            .invoke('review:worktreePrState', {
              projectId: target.project.id,
              worktreePath: target.worktree.path,
            })
            .catch((): WorktreePrState => 'unknown')
          next.set(prKey(target), state)
        }
        if (!closed && !document.hidden) setPullRequests(next)
      } finally {
        reading = false
        if (!closed && !document.hidden) timer = setTimeout(() => void poll(), prRefreshInterval)
      }
    }

    const request = () => {
      void poll()
    }
    document.addEventListener('visibilitychange', request)
    request()
    return () => {
      closed = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', request)
    }
  }, [inventory])

  return pullRequests
}

export function useCityData(targets: WorktreeSelection[]) {
  const agents = useCityAgents()
  const pullRequests = useCityPullRequests(targets)
  return useMemo(() => {
    const uniqueTargets = new Map(targets.map((target) => [target.worktree.path, target]))
    return {
      agents,
      worktrees: [...uniqueTargets.values()].map((target) => ({
        path: target.worktree.path,
        label: worktreeLabel(target.worktree),
        project: target.project.name,
        pullRequest: pullRequests.get(prKey(target)),
      })),
    }
  }, [agents, targets, pullRequests])
}

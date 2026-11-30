import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from 'react'
import type { AgentSession, WorktreePrState } from '../../../shared/ipc'
import { agentActivities, agentStore } from '../agents/agent-store'
import { worktreeLabel, type WorktreeSelection } from '../projects/workspace'
import { paneIds } from '../terminals/pane-tree'
import { terminalStore } from '../terminals/terminal-store'
import { openCitySessions } from './agent-selection'
import type { CityAgent } from './city-data'
import { createCityPrReader, retainCityPrStates } from './city-pr-reader'

const prRefreshInterval = 60_000
// Les cycles restent en série si la Ville est fermée puis rouverte pendant une lecture.
const readCityPullRequests = createCityPrReader((request) => window.wu.invoke('review:worktreePrState', request))

function openAgentPanes() {
  const directories = new Map(
    terminalStore.get().tabs.flatMap(({ tree, cwd }) => paneIds(tree).map((id) => [id, cwd] as const)),
  )
  const panes = new Map<string, AgentSession>()
  for (const [terminalId, info] of agentStore.openPanes()) {
    const cwd = directories.get(terminalId)
    if (!cwd) continue
    panes.set(info.sessionId, {
      id: info.sessionId,
      agent: info.agent,
      state: info.state,
      cwd,
      terminalId,
      updatedAt: info.startedAt,
    })
  }
  return panes
}

async function sessionTitles(sessions: readonly AgentSession[]) {
  const ids = sessions.map(({ id }) => id)
  const titles: Record<string, string> = {}
  const batchSize = 200
  for (let offset = 0; offset < ids.length && !document.hidden; offset += batchSize) {
    Object.assign(
      titles,
      await window.wu
        .invoke('tasks:sessionTitles', {
          sessionIds: ids.slice(offset, offset + batchSize),
        })
        .catch(() => ({})),
    )
  }
  return titles
}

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
          const open = openCitySessions(sessions, openAgentPanes(), terminalStore.hasPane)
          const tasks = await sessionTitles(open)
          if (closed || document.hidden || requested) continue
          setAgents(open.map((session) => ({ session, task: tasks[session.id] })))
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
      window.wu.onAgentEvent((event) => { if (event.type !== 'activity') request() }),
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
  const { keys, inventory } = useMemo(() => {
    const keys = targets.filter(({ worktree }) => worktree.branch).map(prKey).sort()
    return { keys, inventory: JSON.stringify(keys) }
  }, [targets])
  const [pullRequests, setPullRequests] = useState(() => ({ inventory, states: new Map<string, WorktreePrState>() }))
  if (pullRequests.inventory !== inventory) {
    setPullRequests({ inventory, states: retainCityPrStates(pullRequests.states, keys) })
  }

  const getTargets = useEffectEvent(() => targets)
  const getInventory = useEffectEvent(() => inventory)

  useEffect(() => {
    let closed = false
    let reading = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const isCurrent = () => !closed && !document.hidden && inventory === getInventory()

    async function poll() {
      clearTimeout(timer)
      if (reading || !isCurrent()) return
      reading = true
      try {
        const targets = getTargets().flatMap((target) => target.worktree.branch ? [{
          key: prKey(target),
          projectId: target.project.id,
          worktreePath: target.worktree.path,
        }] : [])
        await readCityPullRequests(targets, isCurrent, (key, state) => {
          setPullRequests((previous) => {
            if (previous.inventory !== inventory) return previous
            return { inventory, states: new Map(previous.states).set(key, state) }
          })
        })
      } finally {
        reading = false
        if (isCurrent()) timer = setTimeout(() => void poll(), prRefreshInterval)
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

  return pullRequests.states
}

export function useCityData(targets: WorktreeSelection[]) {
  const agents = useCityAgents()
  const activities = useSyncExternalStore(agentActivities.subscribe, agentActivities.get)
  const agentsWithActivity = useMemo(() => agents.map((agent) => {
    const { session } = agent
    const activity = session.state === 'working' && session.terminalId ? activities.get(session.terminalId) : undefined
    return activity ? { ...agent, activity } : agent
  }), [agents, activities])
  const pullRequests = useCityPullRequests(targets)
  return useMemo(() => {
    const uniqueTargets = new Map(targets.map((target) => [target.worktree.path, target]))
    return {
      agents: agentsWithActivity,
      worktrees: [...uniqueTargets.values()].map((target) => ({
        path: target.worktree.path,
        label: worktreeLabel(target.worktree),
        project: target.project.name,
        pullRequest: pullRequests.get(prKey(target)),
      })),
    }
  }, [agentsWithActivity, targets, pullRequests])
}

import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { AgentHeader } from '../agents/AgentHeader'
import { AgentPortrait } from '../agents/AgentPortrait'
import { agentStore, stateLabel } from '../agents/agent-store'
import { AgentStateIcon } from '../agents/AgentStateIcon'
import { registerCommand, type Command } from '../palette/commands'
import { selectionLabel, worktreeLabel, type ProjectGroup, type WorktreeSelection } from '../projects/workspace'
import { Tabs } from '../shell/design-primitives'
import { paneIds } from './pane-tree'
import type { PaneTree } from './pane-tree'
import { localLinks } from './local-links'
import { terminalStore, type Tab } from './terminal-store'
import './terminals.css'

const TerminalView = lazy(() => import('./TerminalView').then(({ TerminalView }) => ({ default: TerminalView })))

const wheelLinePixels = 16

const terminalCommands: Command[] = [
  {
    id: 'terminals.split-vertical',
    title: 'Scinder le terminal verticalement',
    keybinding: 'Ctrl+Shift+D',
    run: () => terminalStore.split('row'),
  },
  {
    id: 'terminals.split-horizontal',
    title: 'Scinder le terminal horizontalement',
    keybinding: 'Ctrl+Shift+E',
    run: () => terminalStore.split('column'),
  },
  {
    id: 'terminals.close-pane',
    title: 'Fermer le volet de terminal',
    keybinding: 'Ctrl+Shift+W',
    run: () => terminalStore.closeActivePane(),
  },
]

function Panes({
  tab,
  branch,
  tree,
  visible,
  focusRequest,
  opacity,
  ligatures,
}: {
  tab: Tab
  branch?: string
  tree: PaneTree
  visible: boolean
  focusRequest: number
  opacity: number
  ligatures: boolean
}) {
  if (tree.type === 'split')
    return (
      <div className="terminal-split" data-dir={tree.dir}>
        <Panes tab={tab} branch={branch} tree={tree.a} visible={visible} focusRequest={focusRequest} opacity={opacity} ligatures={ligatures} />
        <Panes tab={tab} branch={branch} tree={tree.b} visible={visible} focusRequest={focusRequest} opacity={opacity} ligatures={ligatures} />
      </div>
    )
  const info = agentStore.get(tree.id)
  const header = info && (
    <AgentHeader terminalId={tree.id} info={info} cwd={tab.cwd} branch={branch}
      onClose={() => {
        terminalStore.focusPane(tab.id, tree.id)
        terminalStore.closeActivePane()
      }} />
  )
  return (
    <TerminalView
      header={header}
      key={tree.id}
      id={tree.id}
      cwd={tab.cwd}
      active={visible && tab.activePane === tree.id}
      focusRequest={focusRequest}
      opacity={opacity}
      ligatures={ligatures}
      onFocus={() => terminalStore.focusPane(tab.id, tree.id)}
    />
  )
}

function tabTitle(tab: Tab) {
  const info = paneIds(tab.tree).map((id) => agentStore.get(id)).find((pane) => pane !== undefined)
  const title = <span className="terminal-tab-title">{tab.title}</span>
  if (!info) return title
  const { state } = info
  const { text } = stateLabel[state]
  return (
    <>
      <AgentPortrait {...info} size={20} />
      {title}
      <span className="terminal-tab-state"><AgentStateIcon state={state} /> <span>({text})</span></span>
    </>
  )
}

export const newTerminalShortcut = 'Ctrl+Shift+T'
const tabShortcutsCount = 9

export function TerminalArea({ selection, groups, visible, opacity, ligatures, emptyState, onOpenLocalUrl }: {
  selection: WorktreeSelection | undefined
  groups: ProjectGroup[]
  visible: boolean
  opacity: number
  ligatures: boolean
  emptyState: ReactNode
  onOpenLocalUrl: (cwd: string, url: string) => void
}) {
  const { tabs, activeTab, focusRequest } = useSyncExternalStore(terminalStore.subscribe, terminalStore.get)
  useSyncExternalStore(agentStore.subscribe, agentStore.version) // re-rendu quand un agent change d'état
  const activeCwd = tabs.find((tab) => tab.id === activeTab)?.cwd
  const localUrl = useSyncExternalStore(localLinks.subscribe, () => localLinks.get(activeCwd))
  const [ports, setPorts] = useState<number[]>([])
  const portsRef = useRef(ports)
  const tabList = useRef<HTMLDivElement>(null)
  const tabCount = tabs.length
  const hasTabs = tabCount > 0
  const worktreePath = selection?.worktree.path
  const worktreeTitle = selection && selectionLabel(selection)
  const terminalIds = tabs.flatMap((tab) => paneIds(tab.tree)).join(',')

  useEffect(() => {
    const ids = terminalIds ? terminalIds.split(',') : []
    let active = true
    const refresh = () => {
      void window.wu.invoke('terminal:portsBatch', { ids }).then((results) => {
        if (!active) return
        const next = [...new Set(results.flatMap(({ ports: found }) => found))].sort((a, b) => a - b)
        const previous = portsRef.current
        if (next.length === previous.length && next.every((port, index) => port === previous[index])) return
        portsRef.current = next
        setPorts(next)
      }).catch(() => {})
    }
    if (visible && ids.length) {
      refresh()
      const timer = window.setInterval(refresh, 2000)
      return () => { active = false; window.clearInterval(timer) }
    }
    return () => { active = false }
  }, [terminalIds, visible])
  const visiblePorts = visible ? ports : []

  useEffect(() => registerCommand({
    id: 'terminals.new',
    title: 'Nouveau terminal',
    keybinding: newTerminalShortcut,
    run() {
      const cwd = terminalStore.activeCwd()
      if (cwd) {
        terminalStore.openTab(cwd, cwd.split('/').at(-1) ?? cwd)
      } else if (worktreePath && worktreeTitle) {
        terminalStore.openTab(worktreePath, worktreeTitle)
      }
    },
  }), [worktreePath, worktreeTitle])

  useEffect(() => {
    const unregister = terminalCommands.map(registerCommand)
    return () => unregister.forEach((remove) => remove())
  }, [])

  useEffect(() => {
    const unregister = Array.from({ length: tabShortcutsCount }, (_, index) => registerCommand({
      id: `terminals.tab-${index + 1}`,
      title: `Sélectionner l’onglet ${index + 1}`,
      keybinding: `Alt+${index + 1}`,
      searchOnly: index >= tabCount,
      run: () => terminalStore.selectTab(index),
    }))
    return () => unregister.forEach((remove) => remove())
  }, [tabCount])

  useEffect(() => {
    const list = tabList.current
    if (!list) return
    const scrollTabs = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
          list.scrollWidth === list.clientWidth) return
      event.preventDefault()
      const distance = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? wheelLinePixels
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? list.clientWidth : 1
      list.scrollLeft += event.deltaY * distance
    }
    list.addEventListener('wheel', scrollTabs, { passive: false })
    return () => list.removeEventListener('wheel', scrollTabs)
  }, [hasTabs])

  useLayoutEffect(() => {
    const list = tabList.current
    if (!list || !visible) return
    const active = list.querySelector('[aria-selected="true"]')
    const reveal = () => active?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    reveal()
    const resize = new ResizeObserver(reveal)
    resize.observe(list)
    return () => resize.disconnect()
  }, [activeTab, visible])

  const branches = new Map(groups.flatMap(({ worktrees }) => worktrees.map((worktree) => [worktree.path, worktreeLabel(worktree)])))
  if (!hasTabs) return emptyState
  return (
    <Tabs.Root asChild value={activeTab ?? ''} activationMode="manual"
      onValueChange={(id) => terminalStore.selectTab(tabs.findIndex((tab) => tab.id === id))}>
      <section className="terminal-area" aria-label="Terminaux">
        <Tabs.List ref={tabList} aria-label="Onglets de terminaux">
          {tabs.map((tab, index) => (
            <Tabs.Tab key={tab.id} value={tab.id} title={tab.title}
              onClick={() => {
                if (tab.id === activeTab && tabList.current?.contains(document.activeElement)) {
                  terminalStore.selectTab(index)
                }
              }}>
              {tabTitle(tab)}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {localUrl && activeCwd && (
          <div className="terminal-local-link">
            <button type="button" title={localUrl}
              onClick={() => onOpenLocalUrl(activeCwd, localUrl)}>
              Ouvrir {new URL(localUrl).host} dans le navigateur
            </button>
          </div>
        )}
        {visiblePorts.length > 0 && activeCwd && (
          <div className="terminal-local-link" aria-label="Ports ouverts">
            {visiblePorts.map((port) => (
              <button key={port} type="button" onClick={() => onOpenLocalUrl(activeCwd, `http://localhost:${port}`)}>
                Ouvrir localhost:{port}
              </button>
            ))}
          </div>
        )}
        {/* Les terminaux continuent à recevoir leur sortie dans les onglets inactifs. */}
        {tabs.map((tab) => (
          <Tabs.Content key={tab.id} value={tab.id} forceMount className="terminal-tab" hidden={tab.id !== activeTab}>
            <Suspense fallback={null}>
              <Panes tab={tab} branch={branches.get(tab.cwd)} tree={tab.tree} visible={visible && tab.id === activeTab} focusRequest={focusRequest} opacity={opacity} ligatures={ligatures} />
            </Suspense>
          </Tabs.Content>
        ))}
      </section>
    </Tabs.Root>
  )
}

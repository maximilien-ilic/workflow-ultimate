import { lazy, Suspense, useEffect, useSyncExternalStore } from 'react'
import { AgentHeader } from '../agents/AgentHeader'
import { agentStore, stateLabel } from '../agents/agent-store'
import { AgentStateIcon } from '../agents/AgentStateIcon'
import { registerCommand, type Command } from '../palette/commands'
import { selectionLabel, worktreeLabel, type ProjectGroup, type WorktreeSelection } from '../projects/workspace'
import { Button } from '../shell/design-primitives'
import { paneIds } from './pane-tree'
import type { PaneTree } from './pane-tree'
import { terminalStore, type Tab } from './terminal-store'
import './terminals.css'

const TerminalView = lazy(() => import('./TerminalView').then(({ TerminalView }) => ({ default: TerminalView })))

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
  ...Array.from({ length: 9 }, (_, index) => ({
    id: `terminals.tab-${index + 1}`,
    title: `Sélectionner l’onglet ${index + 1}`,
    keybinding: `Alt+${index + 1}`,
    run: () => terminalStore.selectTab(index),
  })),
]

function Panes({
  tab,
  branch,
  tree,
  visible,
  focusRequest,
}: {
  tab: Tab
  branch?: string
  tree: PaneTree
  visible: boolean
  focusRequest: number
}) {
  if (tree.type === 'split')
    return (
      <div className="terminal-split" data-dir={tree.dir}>
        <Panes tab={tab} branch={branch} tree={tree.a} visible={visible} focusRequest={focusRequest} />
        <Panes tab={tab} branch={branch} tree={tree.b} visible={visible} focusRequest={focusRequest} />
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
      onFocus={() => terminalStore.focusPane(tab.id, tree.id)}
    />
  )
}

function tabTitle(tab: Tab) {
  const state = paneIds(tab.tree)
    .map((id) => agentStore.stateOf(id))
    .find(Boolean)
  if (!state) return tab.title
  const { text } = stateLabel[state]
  return (
    <>
      <AgentStateIcon state={state} /> {tab.title} <span>({text})</span>
    </>
  )
}

export function TerminalArea({ selection, groups, visible }: {
  selection: WorktreeSelection | undefined
  groups: ProjectGroup[]
  visible: boolean
}) {
  const { tabs, activeTab, focusRequest } = useSyncExternalStore(terminalStore.subscribe, terminalStore.get)
  useSyncExternalStore(agentStore.subscribe, agentStore.version) // re-rendu quand un agent change d'état
  const worktreePath = selection?.worktree.path
  const worktreeTitle = selection && selectionLabel(selection)

  useEffect(() => registerCommand({
    id: 'terminals.new',
    title: 'Nouveau terminal',
    keybinding: 'Ctrl+Shift+T',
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

  const branches = new Map(groups.flatMap(({ worktrees }) => worktrees.map((worktree) => [worktree.path, worktreeLabel(worktree)])))
  if (tabs.length === 0) return <p className="terminal-empty shell-tile">Aucun terminal ouvert.</p>
  return (
    <section className="terminal-area" aria-label="Terminaux">
      <div role="tablist" aria-label="Onglets de terminaux">
        {tabs.map((tab, i) => (
          <Button
            key={tab.id}
            role="tab"
            aria-selected={tab.id === activeTab}
            onClick={() => terminalStore.selectTab(i)}
          >
            {tabTitle(tab)}
          </Button>
        ))}
      </div>
      {/* Les onglets inactifs restent montés (masqués) : leurs terminaux continuent d'afficher la sortie. */}
      {tabs.map((tab) => (
        <div key={tab.id} role="tabpanel" className="terminal-tab" hidden={tab.id !== activeTab}>
          <Suspense fallback={null}>
            <Panes tab={tab} branch={branches.get(tab.cwd)} tree={tab.tree} visible={visible && tab.id === activeTab} focusRequest={focusRequest} />
          </Suspense>
        </div>
      ))}
    </section>
  )
}

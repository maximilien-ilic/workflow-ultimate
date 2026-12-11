import { Boxes, ChevronRight, PanelLeft, PanelRight, PencilLine, Plus, Sparkles, Users } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'
import { iconSize } from './icon-size'
import { themeChoice } from '../../../shared/appearance-settings'
import { panelCommandBindings } from '../../../shared/keybindings'
import { maxPanelWidth, minPanelWidth } from '../../../shared/layout-defaults'
import type { Settings } from '../../../shared/settings'
import { CommandPalette } from '../palette/CommandPalette'
import { commandRegistry, registerCommand, type Command } from '../palette/commands'
import { Diagnostics } from './Diagnostics'
import { HookSettings } from './HookSettings'
import { AccountSettings } from '../agents/AccountSettings'
import { NtfySettings } from './NtfySettings'
import { ReminderSettings } from './ReminderSettings'
import { AgentCounts } from '../agents/AgentSidebar'
import { worktreeLabel, type WorktreeSelection } from '../projects/workspace'
import type { useSettings } from './use-settings'
import { BackgroundCanvas, BackgroundGrain } from './LacRougeLandscape'
import { EffectLayer } from './EffectLayer'
import { getThemeBackground, getThemeColors, subscribeTheme } from './app-theme'
import { readable, surfaceContrast } from './surface-contrast'
import logo from '../../../../build/logo.svg?no-inline'
import './layout.css'
import './skins.css'

const DesignSystemDemo = import.meta.env.DEV ? lazy(() => import('./DesignSystemDemo')) : null

const pages = [
  { id: 'atelier', label: 'Atelier', command: null },
  { id: 'diff', label: 'Diff', command: 'review.open' },
  { id: 'tasks', label: 'Tâches', command: 'orchestration.tasks' },
  { id: 'browser', label: 'Navigateur', command: 'browser.open' },
  { id: 'mission', label: 'Mission', command: 'orchestration.mission' },
  { id: 'city', label: 'Ville', command: 'city.open' },
  { id: 'memory', label: 'Mémoire', command: 'memory.open' },
  { id: 'themes', label: 'Thèmes', command: 'shell.themes' },
] as const
export type WorkspacePage = (typeof pages)[number]['id']

function runCommand(id: string) {
  commandRegistry.getCommands().find((command) => command.id === id)?.run()
}

const dockActions = [
  { id: 'terminals.new', label: 'Nouveau terminal', icon: Plus, needsWorktree: false },
  { id: 'agents.start-claude-code', label: 'Lancer Claude Code', icon: Sparkles, needsWorktree: true },
  { id: 'agents.start-codex', label: 'Lancer Codex', icon: Boxes, needsWorktree: true },
  { id: 'prompts.compose', label: 'Composer un prompt', icon: PencilLine, needsWorktree: false },
  { id: 'agents.overview', label: 'Vue d’ensemble des agents', icon: Users, needsWorktree: false },
] as const

type Side = keyof Settings['layout']
const tileTextTokens = ['fg', 'muted', 'blue', 'warn', 'ok', 'error'] as const
const panelNames = { left: 'Barre latérale', right: 'Contexte' }
const panelIds = { left: 'shell-left', right: 'shell-right' }
const clampWidth = (width: number) => Math.min(maxPanelWidth, Math.max(minPanelWidth, Math.round(width)))

function Panel({
  side,
  panel,
  enabled,
  hidden,
  onResize,
  children,
}: {
  side: Side
  panel: Settings['layout'][Side]
  enabled: boolean
  hidden: boolean
  onResize: (width: number) => void
  children?: ReactNode
}) {
  const drag = useRef<AbortController | null>(null)
  const [draft, setDraft] = useState<number | null>(null)
  const direction = side === 'left' ? 1 : -1
  const width = draft ?? panel.width
  useEffect(() => () => drag.current?.abort(), [])

  return (
    <>
      <aside
        className={`shell-tile shell-panel shell-panel-${side}`}
        hidden={hidden}
        id={panelIds[side]}
        aria-label={panelNames[side]}
        style={{ width: `min(${width}px, 36%)` }}
      >
        {children}
      </aside>
      <div
        className={`shell-separator shell-separator-${side}`}
        hidden={hidden}
        tabIndex={enabled ? 0 : -1}
        role="separator"
        aria-label={panelNames[side]}
        aria-orientation="vertical"
        aria-controls={panelIds[side]}
        aria-valuemin={minPanelWidth}
        aria-valuemax={maxPanelWidth}
        aria-valuenow={width}
        onKeyDown={(event) => {
          const delta = event.key === 'ArrowRight' ? 16 : event.key === 'ArrowLeft' ? -16 : 0
          if (!enabled || !delta) return
          event.preventDefault()
          onResize(clampWidth(width + delta * direction))
        }}
        onPointerDown={(event) => {
          if (!enabled || event.button !== 0 || !event.isPrimary) return
          event.preventDefault()
          event.currentTarget.focus({ preventScroll: true })
          drag.current?.abort()
          const controller = new AbortController()
          drag.current = controller
          const options = { signal: controller.signal }
          const { pointerId, clientX } = event
          const resized = (x: number) => clampWidth(width + (x - clientX) * direction)
          const end = () => {
            controller.abort()
            drag.current = null
            setDraft(null)
          }

          // Le pointeur peut rester dans la fenêtre après la perte de capture.
          window.addEventListener(
            'pointermove',
            (move) => {
              if (move.pointerId === pointerId && move.buttons & 1) setDraft(resized(move.clientX))
            },
            options,
          )
          window.addEventListener(
            'pointerup',
            (up) => {
              if (up.pointerId !== pointerId || up.button !== 0) return
              end()
              onResize(resized(up.clientX))
            },
            options,
          )
          window.addEventListener(
            'pointercancel',
            (cancel) => {
              if (cancel.pointerId === pointerId) end()
            },
            options,
          )
          window.addEventListener('blur', end, options)
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
      />
    </>
  )
}

export function ShellLayout({
  settingsState,
  children,
  leftPanel,
  rightPanel,
  page,
  focusMode,
  onLeaveFocusMode,
  notice,
  selection,
  showAtelier,
  discoverCommands,
  searchSessions,
}: {
  settingsState: ReturnType<typeof useSettings>
  children: ReactNode
  leftPanel?: ReactNode
  rightPanel?: ReactNode
  page: WorkspacePage
  focusMode?: boolean
  onLeaveFocusMode?: () => void
  notice?: ReactNode
  selection?: WorktreeSelection
  showAtelier: () => void
  discoverCommands?: () => Promise<readonly Command[]>
  searchSessions?: ComponentProps<typeof CommandPalette>['searchSessions']
}) {
  const { settings, ready, error, update, appearance } = settingsState
  const { background, liveBackground, panelOpacity, density } = appearance
  const themeBackground = useSyncExternalStore(subscribeTheme, getThemeBackground)
  const shell = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const style = shell.current?.style
    if (!style) return
    style.setProperty('--panel-opacity', `${panelOpacity}%`)
    function recolor() {
      const colors = getThemeColors()
      const { background, ink } = surfaceContrast(colors.panel, panelOpacity)
      for (const token of tileTextTokens) {
        style?.setProperty(`--tile-ink-${token}`, readable(colors[token], background, ink))
      }
    }
    recolor()
    return subscribeTheme(recolor)
  }, [panelOpacity])
  useLayoutEffect(() => {
    // Les dialogues Radix sont hors de .shell : la densité se pose sur la racine du document.
    document.documentElement.dataset.density = density
    return () => { delete document.documentElement.dataset.density }
  }, [density])
  const atelierButton = useRef<HTMLButtonElement>(null)
  const previousPage = useRef(page)
  const panelButtons = useRef<Record<Side, HTMLButtonElement | null>>({ left: null, right: null })
  const toggle = useCallback(
    (side: Side) => {
      const focused = document.activeElement
      const panelId = panelIds[side]
      if (document.getElementById(panelId)?.contains(focused) || focused?.getAttribute('aria-controls') === panelId) {
        // Le panneau et sa poignée vont disparaître : déplacer le focus avant leur retrait.
        panelButtons.current[side]?.focus()
      }

      update((previous) => ({
        ...previous,
        layout: {
          ...previous.layout,
          [side]: { ...previous.layout[side], visible: !previous.layout[side].visible },
        },
      }))
    },
    [update],
  )

  useEffect(() => {
    const removeLeft = registerCommand({
      id: 'shell.toggle-left',
      title: 'Basculer la barre latérale',
      keybinding: panelCommandBindings['shell.toggle-left'],
      run: () => toggle('left'),
    })
    const removeRight = registerCommand({
      id: 'shell.toggle-right',
      title: 'Basculer le panneau de contexte',
      keybinding: panelCommandBindings['shell.toggle-right'],
      run: () => toggle('right'),
    })
    return () => {
      removeLeft()
      removeRight()
    }
  }, [toggle])

  useEffect(() => window.wu.onShellAgentAction(runCommand), [])

  useLayoutEffect(() => {
    const focus = document.activeElement
    if (page === 'atelier' && previousPage.current !== page &&
      (focus === document.body || focus?.closest('[hidden]'))) atelierButton.current?.focus()
    previousPage.current = page
  }, [page])

  useEffect(() => {
    if (page === 'atelier') return
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) {
        event.preventDefault()
        showAtelier()
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [page, showAtelier])

  const { layout } = settings
  const rightAvailable = Boolean(rightPanel) && page === 'atelier'
  const panel = (side: Side, contents: ReactNode) => (
    <Panel
      side={side}
      panel={layout[side]}
      enabled={ready}
      hidden={page !== 'atelier'}
      onResize={(width) =>
        update((previous) => ({
          ...previous,
          layout: { ...previous.layout, [side]: { ...previous.layout[side], width } },
        }))
      }
    >
      {contents}
    </Panel>
  )

  return (
    <div className="shell" ref={shell} data-focus-mode={focusMode || undefined}>
      <BackgroundCanvas kind={background === themeChoice ? themeBackground : background} live={liveBackground && page !== 'city'} />
      <BackgroundGrain />
      {page !== 'city' && <EffectLayer appearance={appearance} />}
      <header className="shell-tile shell-bar">
        <nav aria-label="Espaces de travail" className="shell-spaces">
          <button className="shell-logo" type="button" aria-label="Ouvrir l’accueil"
            onClick={() => runCommand('shell.home')}>
            <img src={logo} alt="" width={30} height={30} />
          </button>
          {pages.map(({ id, label, command }, index) => (
            <button key={id} type="button" ref={id === 'atelier' ? atelierButton : undefined}
              aria-current={id === page ? 'page' : undefined}
              disabled={id === 'themes' && !ready}
              onClick={() => command ? runCommand(command) : showAtelier()}>
              <span aria-hidden="true">{index + 1} </span>{label}
            </button>
          ))}
        </nav>
        {selection && <p className="shell-branch" aria-label="Projet et branche">
          <strong>{selection.project.name}</strong><ChevronRight aria-hidden="true" size={iconSize.small} />
          <span>{worktreeLabel(selection.worktree)}</span>
        </p>}
        <AgentCounts />
      </header>
      <nav className="shell-tile shell-dock" aria-label="Actions de l’atelier">
        <CommandPalette
          enabled={ready}
          discover={discoverCommands}
          searchSessions={searchSessions}
          keybindings={settings.keybindings}
          onKeybindingChange={(id, keybinding) =>
            update((previous) => ({
              ...previous,
              keybindings: { ...previous.keybindings, [id]: keybinding },
            }))
          }
        />
        {dockActions.map(({ id, label, icon: Icon, needsWorktree }) => (
          <button key={id} type="button" aria-label={label} title={label}
            onClick={() => runCommand(id)} disabled={needsWorktree && !selection}>
            <Icon aria-hidden="true" size={iconSize.large} />
          </button>
        ))}
        <div className="shell-dock-rule" aria-hidden="true" />
        {(['left', 'right'] as const).map((side) => {
          const Icon = side === 'left' ? PanelLeft : PanelRight
          return (
            <button key={side} type="button" ref={(button) => { panelButtons.current[side] = button }}
              aria-label={panelNames[side]} title={panelNames[side]}
              disabled={!ready || (side === 'right' && !rightAvailable)}
              aria-pressed={layout[side].visible && (side === 'left' || rightAvailable)}
              onClick={() => toggle(side)}>
              <Icon aria-hidden="true" size={iconSize.large} />
            </button>
          )
        })}
      </nav>
      <main className="shell-panes" data-page={page}>
        {layout.left.visible && panel('left', leftPanel)}
        <div className="shell-center">
          {error && <p role="alert" className="shell-error">{error}</p>}
          {notice}
          {focusMode && <button type="button" className="focus-exit" onClick={onLeaveFocusMode}>
            Quitter le mode Focus
          </button>}
          {children}
        </div>
        {layout.right.visible && rightPanel && panel('right', rightPanel)}
      </main>
      <Diagnostics />
      <NtfySettings />
      <ReminderSettings />
      <HookSettings projectId={selection?.project.id} />
      <AccountSettings />
      {DesignSystemDemo && <Suspense><DesignSystemDemo /></Suspense>}
    </div>
  )
}

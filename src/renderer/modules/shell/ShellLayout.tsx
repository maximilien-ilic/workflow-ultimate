import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { panelCommandBindings } from '../../../shared/keybindings'
import { maxPanelWidth, minPanelWidth } from '../../../shared/layout-defaults'
import type { Settings } from '../../../shared/settings'
import { CommandPalette } from '../palette/CommandPalette'
import { commandRegistry, registerCommand, type Command } from '../palette/commands'
import { Diagnostics } from './Diagnostics'
import { KdeTheme } from './KdeTheme'
import { ThemeButton } from './ThemeEditor'
import { useSettings } from './use-settings'
import './layout.css'

const DesignSystemDemo = import.meta.env.DEV ? lazy(() => import('./DesignSystemDemo')) : null

type Side = keyof Settings['layout']
const panelNames = { left: 'Barre latérale', right: 'Contexte' }
const panelIds = { left: 'shell-left', right: 'shell-right' }
const clampWidth = (width: number) => Math.min(maxPanelWidth, Math.max(minPanelWidth, Math.round(width)))

function Panel({
  side,
  panel,
  enabled,
  onResize,
  children,
}: {
  side: Side
  panel: Settings['layout'][Side]
  enabled: boolean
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
        className={`shell-panel shell-panel-${side}`}
        id={panelIds[side]}
        aria-label={panelNames[side]}
        style={{ width: `min(${width}px, 36%)` }}
      >
        {children}
      </aside>
      <div
        className={`shell-separator shell-separator-${side}`}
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
  children,
  leftPanel,
  rightPanel,
  discoverCommands,
}: {
  children: ReactNode
  leftPanel?: ReactNode
  rightPanel?: ReactNode
  discoverCommands?: () => Promise<readonly Command[]>
}) {
  const { settings, ready, error, update } = useSettings()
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

  useEffect(() => window.wu.onShellAgentAction((action) => {
    commandRegistry.getCommands().find(({ id }) => id === action)?.run()
  }), [])

  const { layout } = settings
  const panel = (side: Side, contents: ReactNode) => (
    <Panel
      side={side}
      panel={layout[side]}
      enabled={ready}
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
    <div className="shell">
      <div className="shell-controls">
        {(['left', 'right'] as const).map((side) => (
          <button
            key={side}
            ref={(button) => { panelButtons.current[side] = button }}
            type="button"
            disabled={!ready}
            aria-pressed={layout[side].visible}
            onClick={() => toggle(side)}
          >
            {panelNames[side]}
          </button>
        ))}
        <CommandPalette
          enabled={ready}
          discover={discoverCommands}
          keybindings={settings.keybindings}
          onKeybindingChange={(id, keybinding) =>
            update((previous) => ({
              ...previous,
              keybindings: { ...previous.keybindings, [id]: keybinding },
            }))
          }
        />
        <ThemeButton enabled={ready} settingsError={error} />
        <KdeTheme controls />
      </div>
      {error && <p role="alert">{error}</p>}
      <Diagnostics />
      {DesignSystemDemo && <Suspense><DesignSystemDemo /></Suspense>}
      <div className="shell-panes">
        {layout.left.visible && panel('left', leftPanel)}
        <div className="shell-center">{children}</div>
        {layout.right.visible && panel('right', rightPanel)}
      </div>
    </div>
  )
}

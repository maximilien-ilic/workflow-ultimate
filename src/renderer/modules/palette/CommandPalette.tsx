import { Search } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { iconSize } from '../shell/icon-size'
import { keybindingFromKey, normalizeKeybinding, paletteKeybinding, type Keybindings } from '../../../shared/keybindings'
import { commandKeybinding, commandRegistry, findCommands, shortcutConflict, type Command } from './commands'
import { Shortcut } from './Shortcut'
import './palette.css'

const SESSION_PREFIX = '?'
const MIN_SESSION_QUERY = 2
const SESSION_SEARCH_DELAY_MS = 250
export type SessionSearchOutcome = { query: string; commands: readonly Command[]; message?: string }

export function CommandPalette({
  enabled,
  keybindings,
  onKeybindingChange,
  discover,
  searchSessions,
}: {
  enabled: boolean
  keybindings: Keybindings
  onKeybindingChange: (id: string, keybinding: string) => void
  discover?: () => Promise<readonly Command[]>
  searchSessions?: (query: string) => Promise<Omit<SessionSearchOutcome, 'query'>>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const previousFocus = useRef<HTMLElement | null>(undefined)
  const titleId = useId()
  const listId = useId()
  const commands = useSyncExternalStore(commandRegistry.subscribe, commandRegistry.getCommands)
  const [query, setQuery] = useState('')
  const [discovered, setDiscovered] = useState<readonly Command[]>([])
  const discovery = useRef(0)
  const [active, setActive] = useState(0)
  const [editing, setEditing] = useState<Command | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [found, setFound] = useState<SessionSearchOutcome>({ query: '', commands: [] })
  const sessionMode = query.startsWith(SESSION_PREFIX)
  const sessionQuery = sessionMode ? query.slice(SESSION_PREFIX.length).trim() : ''
  const candidates = query.trim() ? [...commands, ...discovered] : commands.filter(({ searchOnly }) => !searchOnly)
  const sessionSearchReady = sessionQuery.length >= MIN_SESSION_QUERY
  const matches = sessionMode ? (found.query === sessionQuery ? found.commands : []) : findCommands(candidates, query)
  const emptyMessage = !sessionMode ? 'Aucune commande trouvée.'
    : !sessionSearchReady ? 'Tapez au moins 2 caractères après le ?.'
    : found.query !== sessionQuery ? 'Recherche dans les sessions…'
    : found.message ?? 'Aucune session trouvée.'
  const selected = matches[Math.min(active, matches.length - 1)]
  const selectedId = selected && `${listId}-${selected.id}`

  const show = useCallback(() => {
    if (!dialog.current || dialog.current.open) return
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setQuery('')
    setActive(0)
    setEditing(null)
    setError('')
    dialog.current.showModal()
    search.current?.focus()
    setDiscovered([])
    const request = ++discovery.current
    void discover?.().then((entries) => {
      if (discovery.current === request && dialog.current?.open) setDiscovered(entries)
    }).catch(console.error)
  }, [discover])

  useLayoutEffect(() => {
    const bindings = new Set<string>()
    if (enabled) {
      bindings.add(paletteKeybinding)
      for (const command of commands) {
        const binding = commandKeybinding(command, keybindings)
        if (binding) bindings.add(binding)
      }
    }
    void window.wu.invoke('browser:shortcuts', { bindings: [...bindings] }).catch(console.error)
  }, [commands, enabled, keybindings])

  useLayoutEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!enabled || event.defaultPrevented || event.repeat || event.isComposing) return
      if (event.getModifierState('AltGraph')) return
      const binding = keybindingFromKey(event)
      if (!binding || dialog.current?.open) return
      if (event.ctrlKey && !event.shiftKey && event.target instanceof Element && event.target.closest('.terminal-host')) return
      if (binding === paletteKeybinding) {
        event.preventDefault()
        event.stopPropagation()
        show()
        return
      }

      // Les personnalisations enregistrées restent prioritaires si une nouvelle commande reprend leur touche.
      const command = commands.find(({ id }) => keybindings[id] === binding) ??
        commands.find((entry) => commandKeybinding(entry, keybindings) === binding)
      if (command) {
        event.preventDefault()
        event.stopPropagation()
        command.run()
      }
    }

    // Les raccourcis doivent être actifs dès que le dock est activé. Ils passent avant xterm.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [commands, enabled, keybindings, show])

  useEffect(() => {
    if (!sessionSearchReady || !searchSessions) return
    let current = true
    const timer = setTimeout(() => {
      searchSessions(sessionQuery)
        .catch((error: unknown) => {
          console.error(error)
          return { commands: [], message: 'La recherche dans les sessions a échoué.' }
        })
        .then((outcome) => { if (current) setFound({ ...outcome, query: sessionQuery }) })
    }, SESSION_SEARCH_DELAY_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [searchSessions, sessionQuery, sessionSearchReady])

  useEffect(() => {
    if (dialog.current?.open && selectedId) {
      document.getElementById(selectedId)?.scrollIntoView({ block: 'nearest' })
    }
  }, [selectedId])

  function restoreFocus() {
    const previous = previousFocus.current
    if (previous === undefined) return
    previousFocus.current = undefined
    if (previous && previous !== document.body && previous.isConnected) previous.focus()
    else opener.current?.focus()
  }

  function run(command: Command) {
    dialog.current?.close()
    // Un autre dialogue doit enregistrer le bon point de retour avant son ouverture.
    restoreFocus()
    command.run()
  }

  return (
    <>
      <button ref={opener} type="button" disabled={!enabled} onClick={show}
        aria-label={`Commandes (${paletteKeybinding})`} title={`Commandes (${paletteKeybinding})`}>
        <Search aria-hidden="true" size={iconSize.large} />
      </button>
      <dialog
        ref={dialog}
        className="command-palette"
        aria-labelledby={titleId}
        onClose={() => {
          if (!dialog.current?.open) restoreFocus()
        }}
      >
        <h2 id={titleId}>Palette de commandes</h2>
        <div className="palette-search">
          <Search aria-hidden="true" size={iconSize.medium} />
          <input
            ref={search}
            type="text"
            role="combobox"
            aria-label="Rechercher une commande"
            placeholder="Rechercher une commande…"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={selectedId}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActive(0)
            }}
            onKeyDown={(event) => {
              if (!selected || event.nativeEvent.isComposing) return
              const delta = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
              if (delta) {
                event.preventDefault()
                setActive(
                  (index) => (Math.min(index, matches.length - 1) + delta + matches.length) % matches.length,
                )
              } else if (event.key === 'Enter') {
                event.preventDefault()
                run(selected)
              }
            }}
          />
        </div>
        <ul id={listId} role="listbox" aria-label="Commandes">
          {matches.map((command) => (
            <li
              key={command.id}
              id={`${listId}-${command.id}`}
              role="option"
              aria-selected={command === selected}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => run(command)}
            >
              {command.title}
              <Shortcut binding={commandKeybinding(command, keybindings)} />
            </li>
          ))}
        </ul>
        <p className="palette-hint">Tapez ? puis un texte pour chercher dans toutes les sessions.</p>
        {!matches.length && <p role="status">{emptyMessage}</p>}
        <div className="palette-actions">
          <button
            type="button"
            disabled={!selected || !commands.includes(selected)}
            onClick={() => {
              if (!selected) return
              setEditing(selected)
              setDraft(commandKeybinding(selected, keybindings) ?? '')
              setError('')
            }}
          >
            Modifier le raccourci
          </button>
          <button type="button" onClick={() => dialog.current?.close()}>
            Fermer
          </button>
        </div>
        {editing && (
          <form
            key={editing.id}
            onSubmit={(event) => {
              event.preventDefault()
              const keybinding = normalizeKeybinding(draft)
              if (!keybinding) {
                setError('Saisissez une combinaison comme Ctrl+J.')
                return
              }
              const conflict = shortcutConflict(commands, keybindings, editing.id, keybinding)
              if (conflict) {
                setError(`Raccourci déjà utilisé par « ${conflict} ».`)
                return
              }
              onKeybindingChange(editing.id, keybinding)
              setEditing(null)
              search.current?.focus()
            }}
          >
            <label>
              Nouveau raccourci
              <input
                autoFocus
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Ctrl+J"
              />
            </label>
            <button type="submit">Enregistrer</button>
            {error && <p role="alert">{error}</p>}
          </form>
        )}
      </dialog>
    </>
  )
}

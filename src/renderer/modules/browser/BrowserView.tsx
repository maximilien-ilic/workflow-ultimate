import { ArrowLeft, ArrowRight, MessageSquarePlus, Plus, RotateCw, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { registerCommand } from '../palette/commands'
import type { ProjectGroup, WorktreeSelection } from '../projects/workspace'
import { Button, Input } from '../shell/design-primitives'
import { iconSize } from '../shell/icon-size'
import type { browserCommands } from '../../../shared/ipc'
import { ElementNoteForm, useElementPick } from './ElementNote'
import { addressToUrl, browserStore, type BrowserTab } from './browser-store'
import { replayKey, useAppOverlayOpen } from './overlay'
import './browser.css'

const ANNOTATE_KEYBINDING = 'Ctrl+Alt+Shift+N'
const MESSAGE_NO_WORKTREE = 'Sélectionnez un worktree dans la barre latérale.'
const MESSAGE_EMPTY = 'Saisissez une adresse : les serveurs locaux et les adresses que vous ouvrez sont autorisés.'
const MESSAGE_PICKING = 'Cliquez un élément de la page, ou parcourez-la avec Tab et validez avec Entrée (Échap pour annuler).'
const MESSAGE_INVALID = 'Adresse invalide : seules les adresses http et https s’ouvrent ici.'

const tabAddress = (tab: BrowserTab) => tab.failure?.url || tab.pageUrl || tab.url
const tabLabel = (tab: BrowserTab) => tab.title || tabAddress(tab) || 'Nouvel onglet'

// La vue web est une vue native posée par le main sur cette zone : on lui envoie ses bornes.
function usePlacement(viewport: React.RefObject<HTMLDivElement | null>, tabId: string | null, projectId: string | null) {
  useLayoutEffect(() => {
    const element = viewport.current
    const place = () => {
      const rect = element?.getBoundingClientRect()
      const bounds = {
        x: Math.max(0, Math.round(rect?.x ?? 0)),
        y: Math.max(0, Math.round(rect?.y ?? 0)),
        width: Math.round(rect?.width ?? 0),
        height: Math.round(rect?.height ?? 0),
      }
      const tab = tabId && projectId ? { tabId, projectId } : null
      void window.wu.invoke('browser:layout', { tab, bounds })
    }
    place()
    if (!element || !tabId) return
    const observer = new ResizeObserver(place)
    observer.observe(element)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [viewport, tabId, projectId])
}

export function BrowserView({ active, onOpen, selection, groups }: {
  active: boolean
  onOpen: () => void
  selection: WorktreeSelection | undefined
  groups: ProjectGroup[]
}) {
  useSyncExternalStore(browserStore.subscribe, browserStore.version)
  useEffect(() => window.wu.onBrowserEvent((event) => (event.type === 'key' ? replayKey(event) : browserStore.apply(event))), [])
  const overlayOpen = useAppOverlayOpen()
  const knownWorktrees = useRef(new Map<string, Set<string>>())
  useEffect(() => {
    const previous = knownWorktrees.current
    const next = new Map<string, Set<string>>()
    for (const { project, worktrees, error } of groups) {
      const known = previous.get(project.id) ?? new Set<string>()
      const paths = error ? known : new Set(worktrees.map(({ path }) => path))
      for (const path of known) if (!paths.has(path)) browserStore.removeWorktree(project.id, path)
      next.set(project.id, paths)
    }
    for (const id of previous.keys()) if (!next.has(id)) browserStore.removeProject(id)
    knownWorktrees.current = next
  }, [groups])
  useEffect(() => registerCommand({ id: 'browser.open', title: 'Ouvrir le navigateur', run: onOpen }), [onOpen])
  const [invalid, setInvalid] = useState(false)
  const viewport = useRef<HTMLDivElement>(null)
  const cwd = selection?.worktree.path
  const projectId = selection?.project.id
  const tabs = cwd && projectId ? browserStore.tabsOf(cwd, projectId) : []
  const tab = cwd && projectId ? browserStore.activeOf(cwd, projectId) : undefined
  const address = tab ? tabAddress(tab) : undefined
  const shown = active && !overlayOpen && tab?.pageUrl ? tab : undefined
  usePlacement(viewport, shown?.id ?? null, shown?.projectId ?? null)
  const addressInput = useRef<HTMLInputElement>(null)
  const editedTab = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (addressInput.current && editedTab.current !== tab?.id) addressInput.current.value = address ?? ''
  }, [tab?.id, address])
  const annotate = useRef<HTMLButtonElement>(null)
  const returnFocus = useCallback(() => annotate.current?.focus(), [])
  const pick = useElementPick(tab, shown?.id, returnFocus)
  const canAnnotate = Boolean(tab?.pageUrl)
  // La commande reste enregistrée d'un rendu à l'autre : elle lit la dernière bascule via la ref.
  const toggle = useRef(pick.toggle)
  useEffect(() => { toggle.current = pick.toggle })
  useEffect(() => canAnnotate ? registerCommand({
    id: 'browser.annotate', title: 'Annoter un élément', keybinding: ANNOTATE_KEYBINDING, run: () => { onOpen(); toggle.current() },
  }) : undefined, [canAnnotate, onOpen])
  const command = (name: (typeof browserCommands)[number]) =>
    tab && void window.wu.invoke('browser:command', { tabId: tab.id, projectId: tab.projectId, command: name })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    editedTab.current = undefined
    const url = addressToUrl(String(new FormData(event.currentTarget).get('address') ?? ''))
    setInvalid(!url)
    if (!url || !cwd || !selection) return
    if (addressInput.current) addressInput.current.value = address ?? ''
    if (tab) browserStore.navigate(tab.id, url)
    else browserStore.open(cwd, selection.project.id, url)
  }

  return (
    <section className="browser-view shell-tile" hidden={!active} aria-label="Navigateur">
      {!selection || !cwd ? <p className="browser-message">{MESSAGE_NO_WORKTREE}</p> : <>
        <nav className="browser-tabs" aria-label="Onglets du navigateur">
          {tabs.map((each) => (
            <Button key={each.id} title={tabAddress(each)} aria-pressed={each.id === tab?.id}
              onClick={() => browserStore.select(cwd, each.id)}>{tabLabel(each)}</Button>
          ))}
          <Button aria-label="Nouvel onglet" title="Nouvel onglet"
            onClick={() => browserStore.newTab(cwd, selection.project.id)}>
            <Plus aria-hidden="true" size={iconSize.small} />
          </Button>
        </nav>
        <form key={tab?.id} className="browser-toolbar" onSubmit={submit}>
          <Button aria-label="Page précédente" disabled={!tab?.canGoBack}
            onClick={() => command('back')}>
            <ArrowLeft aria-hidden="true" size={iconSize.small} />
          </Button>
          <Button aria-label="Page suivante" disabled={!tab?.canGoForward}
            onClick={() => command('forward')}>
            <ArrowRight aria-hidden="true" size={iconSize.small} />
          </Button>
          <Button aria-label="Recharger" disabled={!tab?.pageUrl}
            onClick={() => command('reload')}>
            <RotateCw aria-hidden="true" size={iconSize.small} />
          </Button>
          <Input ref={addressInput} name="address" aria-label="Adresse" defaultValue={address}
            onInput={() => { editedTab.current = tab?.id }} onBlur={() => { editedTab.current = undefined }} placeholder="localhost:5173"
            spellCheck={false} autoComplete="off" />
          <Button type="submit">Ouvrir</Button>
          <Button ref={annotate} aria-label="Annoter un élément" title="Annoter un élément de la page" aria-pressed={pick.picking}
            disabled={!tab?.pageUrl} onClick={pick.toggle}>
            <MessageSquarePlus aria-hidden="true" size={iconSize.small} />
          </Button>
          <Button aria-label="Fermer l’onglet" disabled={!tab} onClick={() => tab && browserStore.close(tab.id)}>
            <X aria-hidden="true" size={iconSize.small} />
          </Button>
        </form>
        {invalid && <p className="shell-error" role="alert">{MESSAGE_INVALID}</p>}
        {tab?.blocked && (
          <p className="browser-blocked" role="alert">
            <span>Navigation bloquée vers <strong>{tab.blocked}</strong></span>
            <Button onClick={() => browserStore.navigate(tab.id, tab.blocked!)}>Ouvrir ici</Button>
          </p>
        )}
        {tab?.failure && (
          <div className="browser-failure shell-error" role="alert">
            <span>Impossible de charger <strong>{tab.failure.url}</strong>{tab.failure.code && ` (${tab.failure.code})`}</span>
            <Button onClick={() => browserStore.navigate(tab.id, tab.failure!.url)}>Réessayer</Button>
          </div>
        )}
        {(pick.picking || pick.status) && (
          <p className="browser-message" role="status">{pick.picking ? MESSAGE_PICKING : pick.status}</p>
        )}
        {pick.picked && <ElementNoteForm picked={pick.picked} cwd={cwd} onClose={pick.close} hidden={pick.picked.tabId !== tab?.id} />}
        <div ref={viewport} className="browser-viewport">
          {!tab?.url && <p className="browser-message">{MESSAGE_EMPTY}</p>}
        </div>
      </>}
    </section>
  )
}

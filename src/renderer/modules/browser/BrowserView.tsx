import { ArrowLeft, ArrowRight, Plus, RotateCw, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { registerCommand } from '../palette/commands'
import type { WorktreeSelection } from '../projects/workspace'
import { Button, Input } from '../shell/design-primitives'
import { iconSize } from '../shell/icon-size'
import { addressToUrl, browserStore, type BrowserTab } from './browser-store'
import './browser.css'

const MESSAGE_NO_WORKTREE = 'Sélectionnez un worktree dans la barre latérale.'
const MESSAGE_EMPTY = 'Saisissez une adresse : les serveurs locaux et les adresses que vous ouvrez sont autorisés.'
const MESSAGE_INVALID = 'Adresse invalide : seules les adresses http et https s’ouvrent ici.'

const tabLabel = (tab: BrowserTab) => tab.title || tab.url || 'Nouvel onglet'

// La vue web est une vue native posée par le main sur cette zone : on lui envoie ses bornes.
// shortcut: les dialogues de l'appli (palette…) passent sous la vue web et ses raccourcis ne marchent pas quand
// la page web a le focus ; masquer la vue pendant un dialogue et relayer les raccourcis si ça gêne.
function usePlacement(viewport: React.RefObject<HTMLDivElement | null>, tabId: string | null) {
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
      void window.wu.invoke('browser:layout', { tabId, bounds })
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
  }, [viewport, tabId])
}

export function BrowserView({ active, onOpen, selection }: {
  active: boolean
  onOpen: () => void
  selection: WorktreeSelection | undefined
}) {
  useSyncExternalStore(browserStore.subscribe, browserStore.version)
  useEffect(() => window.wu.onBrowserEvent(browserStore.apply), [])
  useEffect(() => registerCommand({ id: 'browser.open', title: 'Ouvrir le navigateur', run: onOpen }), [onOpen])
  const [invalid, setInvalid] = useState(false)
  const viewport = useRef<HTMLDivElement>(null)
  const cwd = selection?.worktree.path
  const tabs = cwd ? browserStore.tabsOf(cwd) : []
  const tab = cwd ? browserStore.activeOf(cwd) : undefined
  usePlacement(viewport, active && tab?.url ? tab.id : null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const url = addressToUrl(String(new FormData(event.currentTarget).get('address') ?? ''))
    setInvalid(!url)
    if (!url || !cwd || !selection) return
    if (tab) browserStore.navigate(tab.id, url)
    else browserStore.open(cwd, selection.project.id, url)
  }

  return (
    <section className="browser-view shell-tile" hidden={!active} aria-label="Navigateur">
      {!selection || !cwd ? <p className="browser-message">{MESSAGE_NO_WORKTREE}</p> : <>
        <nav className="browser-tabs" aria-label="Onglets du navigateur">
          {tabs.map((each) => (
            <Button key={each.id} title={each.url} aria-pressed={each.id === tab?.id}
              onClick={() => browserStore.select(cwd, each.id)}>{tabLabel(each)}</Button>
          ))}
          <Button aria-label="Nouvel onglet" title="Nouvel onglet"
            onClick={() => browserStore.newTab(cwd, selection.project.id)}>
            <Plus aria-hidden="true" size={iconSize.small} />
          </Button>
        </nav>
        <form key={`${tab?.id}:${tab?.url}`} className="browser-toolbar" onSubmit={submit}>
          <Button aria-label="Page précédente" disabled={!tab?.canGoBack}
            onClick={() => tab && void window.wu.invoke('browser:command', { tabId: tab.id, command: 'back' })}>
            <ArrowLeft aria-hidden="true" size={iconSize.small} />
          </Button>
          <Button aria-label="Page suivante" disabled={!tab?.canGoForward}
            onClick={() => tab && void window.wu.invoke('browser:command', { tabId: tab.id, command: 'forward' })}>
            <ArrowRight aria-hidden="true" size={iconSize.small} />
          </Button>
          <Button aria-label="Recharger" disabled={!tab?.url}
            onClick={() => tab && void window.wu.invoke('browser:command', { tabId: tab.id, command: 'reload' })}>
            <RotateCw aria-hidden="true" size={iconSize.small} />
          </Button>
          <Input name="address" aria-label="Adresse" defaultValue={tab?.url} placeholder="localhost:5173"
            spellCheck={false} autoComplete="off" />
          <Button type="submit">Ouvrir</Button>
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
        <div ref={viewport} className="browser-viewport">
          {!tab?.url && <p className="browser-message">{MESSAGE_EMPTY}</p>}
        </div>
      </>}
    </section>
  )
}

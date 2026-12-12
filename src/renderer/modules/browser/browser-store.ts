import type { BrowserEvent } from '../../../shared/ipc'

export type BrowserTab = {
  id: string
  cwd: string
  projectId: string
  url: string
  pageUrl: string
  failure: { url: string; code: string } | null
  title: string
  canGoBack: boolean
  canGoForward: boolean
  blocked: string | null
}

const LOOPBACK_ADDRESS = /^(localhost|127\.0\.0\.1|\[::1\])([:/?#]|$)/i
const HOST_WITH_PORT = /^[^/:?#]+:\d+(?:[/?#]|$)/
const WEB_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:'])

// Adresse tapée par l'utilisateur → URL http(s). Sans schéma : http pour un serveur local, https sinon.
export function addressToUrl(text: string): string | null {
  const address = text.trim()
  if (!address) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(address)
    && !LOOPBACK_ADDRESS.test(address)
    && !HOST_WITH_PORT.test(address)
    ? address
    : `${LOOPBACK_ADDRESS.test(address) ? 'http' : 'https'}://${address}`
  if (!URL.canParse(withScheme)) return null
  const url = new URL(withScheme)
  return WEB_PROTOCOLS.has(url.protocol) ? url.href : null
}

let tabs: BrowserTab[] = []
let active = new Map<string, string>() // projet + worktree → onglet affiché
const listeners = new Set<() => void>()
let revision = 0

function commit(next: BrowserTab[], nextActive = active): void {
  tabs = next
  active = nextActive
  revision += 1
  listeners.forEach((listener) => listener())
}

function update(tabId: string, patch: Partial<BrowserTab>): void {
  commit(tabs.map((tab) => (tab.id === tabId ? { ...tab, ...patch } : tab)))
}

function addTab(cwd: string, projectId: string, url: string, id: string = crypto.randomUUID()): string {
  const tab = { id, cwd, projectId, url, pageUrl: '', failure: null, title: '', canGoBack: false, canGoForward: false, blocked: null }
  commit([...tabs, tab], new Map(active).set(`${projectId}:${cwd}`, id))
  return id
}

export const browserStore = {
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  version: () => revision,
  tabsOf: (cwd: string, projectId: string) => tabs.filter((tab) => tab.cwd === cwd && tab.projectId === projectId),
  has: (tabId: string) => tabs.some((tab) => tab.id === tabId),
  activeOf: (cwd: string, projectId: string) => tabs.find((tab) => tab.id === active.get(`${projectId}:${cwd}`)),
  newTab: (cwd: string, projectId: string) => addTab(cwd, projectId, ''),
  open(cwd: string, projectId: string, url: string) {
    const id = addTab(cwd, projectId, '')
    browserStore.navigate(id, url)
    return id
  },
  navigate(tabId: string, url: string) {
    const tab = tabs.find(({ id }) => id === tabId)
    if (!tab) return
    update(tabId, { url, blocked: null })
    void window.wu.invoke('browser:open', { tabId, projectId: tab.projectId, url })
  },
  select(cwd: string, tabId: string) {
    const tab = tabs.find(({ id }) => id === tabId)
    if (tab) commit(tabs, new Map(active).set(`${tab.projectId}:${cwd}`, tabId))
  },
  close(tabId: string) {
    const tab = tabs.find(({ id }) => id === tabId)
    if (!tab) return
    const siblings = browserStore.tabsOf(tab.cwd, tab.projectId)
    const position = siblings.indexOf(tab)
    const remaining = siblings.filter(({ id }) => id !== tabId)
    const neighbour = remaining[Math.min(position, remaining.length - 1)]
    const nextActive = new Map(active)
    const key = `${tab.projectId}:${tab.cwd}`
    if (active.get(key) === tabId) {
      if (neighbour) nextActive.set(key, neighbour.id)
      else nextActive.delete(key)
    }
    commit(tabs.filter(({ id }) => id !== tabId), nextActive)
    void window.wu.invoke('browser:close', { tabId, projectId: tab.projectId })
  },
  removeWorktree(projectId: string, cwd: string) {
    for (const tab of browserStore.tabsOf(cwd, projectId)) browserStore.close(tab.id)
  },
  removeProject(projectId: string) {
    const removed = tabs.filter((tab) => tab.projectId === projectId)
    const removedIds = new Set(removed.map(({ id }) => id))
    const nextActive = new Map([...active].filter(([, id]) => !removedIds.has(id)))
    commit(tabs.filter((tab) => tab.projectId !== projectId), nextActive)
  },
  apply(event: Exclude<BrowserEvent, { type: 'key' }>) {
    if (event.type === 'blocked') return update(event.tabId, { blocked: event.url })
    if (event.type === 'failed') {
      const { tabId, url, code, canGoBack, canGoForward } = event
      return update(tabId, { url, pageUrl: '', title: '', failure: { url, code }, blocked: null, canGoBack, canGoForward })
    }
    // Le main a déjà créé la vue de l'onglet ouvert par un agent.
    if (event.type === 'opened') return void addTab(event.cwd, event.projectId, event.url, event.tabId)
    const { url, title, canGoBack, canGoForward } = event
    update(event.tabId, { url, pageUrl: url, failure: null, title, canGoBack, canGoForward })
  },
  clear() {
    commit([], new Map())
  },
}

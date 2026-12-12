import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addressToUrl, browserStore } from './browser-store'

const projectId = '123e4567-e89b-42d3-a456-426614174000'
const invoke = vi.fn(async () => null)
vi.stubGlobal('window', { wu: { invoke } })

beforeEach(() => {
  browserStore.clear()
  invoke.mockClear()
})

describe('adresse saisie', () => {
  it.each([
    ['localhost:5173', 'http://localhost:5173/'],
    ['127.0.0.1:3000/app', 'http://127.0.0.1:3000/app'],
    ['[::1]:8080', 'http://[::1]:8080/'],
    ['example.com/docs', 'https://example.com/docs'],
    ['example.com:8443/docs', 'https://example.com:8443/docs'],
    ['  http://example.com  ', 'http://example.com/'],
  ])('%s → %s', (text, url) => {
    expect(addressToUrl(text)).toBe(url)
  })

  it.each(['', 'javascript:alert(1)', 'file:///etc/passwd', 'ftp://example.com/'])('refuse « %s »', (text) => {
    expect(addressToUrl(text)).toBeNull()
  })
})

describe('onglets par worktree', () => {
  it('ouvre une URL dans un nouvel onglet actif du worktree', () => {
    const id = browserStore.open('/a', projectId, 'http://localhost:5173/')
    expect(browserStore.tabsOf('/a', projectId)).toMatchObject([{ id, url: 'http://localhost:5173/', projectId }])
    expect(browserStore.activeOf('/a', projectId)?.id).toBe(id)
    expect(browserStore.tabsOf('/b', projectId)).toEqual([])
    expect(invoke).toHaveBeenCalledWith('browser:open', { tabId: id, projectId, url: 'http://localhost:5173/' })
  })

  it('garde plusieurs onglets et active le voisin à la fermeture', () => {
    const first = browserStore.open('/a', projectId, 'http://localhost:1/')
    browserStore.open('/b', projectId, 'http://localhost:9/')
    const second = browserStore.open('/a', projectId, 'http://localhost:2/')
    const third = browserStore.open('/a', projectId, 'http://localhost:3/')
    browserStore.select('/a', second)
    browserStore.close(second)
    expect(browserStore.tabsOf('/a', projectId).map(({ id }) => id)).toEqual([first, third])
    expect(browserStore.activeOf('/a', projectId)?.id).toBe(third)
    browserStore.close(third)
    expect(browserStore.activeOf('/a', projectId)?.id).toBe(first)
    expect(invoke).toHaveBeenCalledWith('browser:close', { tabId: second, projectId })
  })

  it('un nouvel onglet vide n’ouvre rien avant la saisie d’une adresse', () => {
    const id = browserStore.newTab('/a', projectId)
    expect(invoke).not.toHaveBeenCalled()
    browserStore.navigate(id, 'http://localhost:3000/')
    expect(browserStore.activeOf('/a', projectId)).toMatchObject({ id, url: 'http://localhost:3000/' })
    expect(invoke).toHaveBeenCalledWith('browser:open', { tabId: id, projectId, url: 'http://localhost:3000/' })
  })

  it('applique les événements de page et de blocage', () => {
    const id = browserStore.open('/a', projectId, 'http://localhost:3000/')
    browserStore.apply({ type: 'blocked', tabId: id, url: 'https://tracker.test/' })
    expect(browserStore.activeOf('/a', projectId)?.blocked).toBe('https://tracker.test/')
    browserStore.apply({ type: 'page', tabId: id, url: 'http://localhost:3000/x', title: 'X', canGoBack: true, canGoForward: false })
    expect(browserStore.activeOf('/a', projectId)).toMatchObject({ url: 'http://localhost:3000/x', title: 'X', canGoBack: true })
    browserStore.navigate(id, 'http://localhost:3000/y')
    expect(browserStore.activeOf('/a', projectId)?.blocked).toBeNull()
  })

  it('affiche l’onglet ouvert par un agent dans son worktree, sans le rouvrir', () => {
    const tabId = '323e4567-e89b-42d3-a456-426614174000'
    browserStore.apply({ type: 'opened', tabId, projectId, cwd: '/a', url: 'http://localhost:3000/' })
    expect(browserStore.activeOf('/a', projectId)).toMatchObject({ id: tabId, projectId, url: 'http://localhost:3000/' })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('isole les onglets par projet quand deux projets partagent le même chemin', () => {
    const other = '223e4567-e89b-42d3-a456-426614174000'
    const oldTab = browserStore.open('/same', projectId, 'http://localhost:1/')
    const newTab = browserStore.open('/same', other, 'http://localhost:2/')
    expect(browserStore.activeOf('/same', projectId)?.id).toBe(oldTab)
    expect(browserStore.activeOf('/same', other)?.id).toBe(newTab)
    browserStore.removeProject(projectId)
    expect(browserStore.tabsOf('/same', projectId)).toEqual([])
    expect(browserStore.activeOf('/same', other)?.id).toBe(newTab)
  })
})

it('ferme les onglets du worktree retiré, y compris les onglets vides', () => {
  const first = browserStore.open('/a', projectId, 'http://localhost:3000/')
  browserStore.newTab('/a', projectId)
  const sibling = browserStore.newTab('/b', projectId)
  const other = browserStore.newTab('/a', 'other')
  browserStore.removeWorktree(projectId, '/a')
  expect(invoke).toHaveBeenCalledWith('browser:close', { tabId: first, projectId })
  expect(browserStore.tabsOf('/a', projectId)).toEqual([])
  expect(browserStore.activeOf('/b', projectId)?.id).toBe(sibling)
  expect(browserStore.activeOf('/a', 'other')?.id).toBe(other)
})

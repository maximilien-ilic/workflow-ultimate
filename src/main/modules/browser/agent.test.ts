import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CliForbiddenError, CliNotFoundError } from '../shell/cli-errors'
import { runBrowserCommand } from './agent'
import type { BrowserTabs, Tab } from './views'

const projectId = 'p1'
const scope = { projectId, cwd: '/repo' }
const session = { sessionId: 's1' }
let dir: string
let attached: boolean
let commands: Record<string, (params: Record<string, unknown>) => unknown>

function fakeContents() {
  return {
    getURL: () => 'http://localhost:3000/',
    getTitle: () => 'Dev',
    loadURL: vi.fn(async () => {}),
    isDevToolsOpened: vi.fn(() => false),
    executeJavaScript: vi.fn(async () => 'Bonjour\nmonde'),
    capturePage: vi.fn(async () => ({ isEmpty: () => false, toPNG: () => Buffer.from('png') })),
    debugger: {
      isAttached: () => attached,
      attach: vi.fn(() => { attached = true }),
      sendCommand: vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
        const command = commands[method]
        if (!command) throw new Error(`commande ${method} inattendue`)
        return command(params)
      }),
    },
  }
}

let contents: ReturnType<typeof fakeContents>
const tab = (tabId: string, origins: string[] = []) =>
  ({ tabId, projectId, view: { webContents: contents }, openedOrigins: new Set(origins) }) as unknown as Tab
let known: Tab[]
const tabs: BrowserTabs = {
  list: vi.fn(() => [{ tabId: 't1', url: 'http://localhost:3000/', title: 'Dev' }]),
  tab: ({ tabId, projectId: owner }) => known.find((candidate) => candidate.tabId === tabId && candidate.projectId === owner),
  create: vi.fn(() => {
    const created = tab('neuf')
    known.push(created)
    return created
  }),
}
const run = (request: Parameters<typeof runBrowserCommand>[2]) => runBrowserCommand({ tabs, captureDir: join(dir, 'captures') }, scope, request)
const target = { ...session, tabId: 't1' }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wu-browser-agent-'))
  attached = false
  commands = {}
  contents = fakeContents()
  known = [tab('t1', ['https://example.com'])]
  vi.mocked(tabs.create).mockClear()
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('ouverture par un agent', () => {
  it('liste les onglets du projet de l’agent', async () => {
    await expect(run({ command: 'browser.tabs', ...session })).resolves.toEqual([{ tabId: 't1', url: 'http://localhost:3000/', title: 'Dev' }])
    expect(tabs.list).toHaveBeenCalledWith(projectId)
  })

  it('ouvre un serveur local dans un nouvel onglet du worktree de l’agent et attend son chargement', async () => {
    await expect(run({ command: 'browser.open', ...session, url: 'http://localhost:3000/' })).resolves.toEqual({
      tabId: 'neuf', url: 'http://localhost:3000/', title: 'Dev', loaded: true,
    })
    expect(tabs.create).toHaveBeenCalledWith(projectId, '/repo', 'http://localhost:3000/')
    expect(contents.loadURL).toHaveBeenCalledWith('http://localhost:3000/')
  })

  it('signale un chargement en échec sans perdre l’onglet', async () => {
    contents.loadURL.mockRejectedValueOnce(new Error('ERR_CONNECTION_REFUSED'))
    await expect(run({ command: 'browser.open', ...session, url: 'http://localhost:9/' })).resolves.toMatchObject({ tabId: 'neuf', loaded: false })
  })

  it('refuse une origine non locale dans un nouvel onglet : l’agent n’élargit pas la liste', async () => {
    for (const url of ['https://example.com/', 'file:///etc/passwd', 'javascript:alert(1)', 'pas une url'])
      await expect(run({ command: 'browser.open', ...session, url })).rejects.toBeInstanceOf(CliForbiddenError)
    expect(tabs.create).not.toHaveBeenCalled()
  })

  it('suit dans un onglet existant les origines que l’utilisateur y a ouvertes', async () => {
    await expect(run({ command: 'browser.open', ...target, url: 'https://example.com/doc' })).resolves.toMatchObject({ tabId: 't1' })
    await expect(run({ command: 'browser.open', ...target, url: 'https://autre.test/' })).rejects.toBeInstanceOf(CliForbiddenError)
    expect(contents.loadURL).toHaveBeenCalledOnce()
  })

  it('ne touche jamais l’onglet d’un autre projet', async () => {
    known = [{ ...tab('t2'), projectId: 'autre' } as Tab]
    for (const request of [
      { command: 'browser.open', ...session, tabId: 't2', url: 'http://localhost:3000/' },
      { command: 'browser.text', ...session, tabId: 't2' },
      { command: 'browser.eval', ...session, tabId: 't2', script: '1' },
    ] as const) await expect(run(request)).rejects.toBeInstanceOf(CliNotFoundError)
    expect(contents.loadURL).not.toHaveBeenCalled()
    expect(contents.executeJavaScript).not.toHaveBeenCalled()
  })
})

describe('lecture et actions dans un onglet', () => {
  it('rend l’arbre d’accessibilité sans les nœuds ignorés ni génériques', async () => {
    commands['Accessibility.getFullAXTree'] = () => ({
      nodes: [
        { nodeId: '1', ignored: false, role: { value: 'RootWebArea' }, name: { value: 'Dev' }, childIds: ['2'], backendDOMNodeId: 1 },
        { nodeId: '2', ignored: true, childIds: ['3', '4'] },
        { nodeId: '3', ignored: false, role: { value: 'button' }, name: { value: 'Envoyer' }, childIds: [], backendDOMNodeId: 7 },
        { nodeId: '4', ignored: false, role: { value: 'generic' }, childIds: ['5'], backendDOMNodeId: 8 },
        { nodeId: '5', ignored: false, role: { value: 'textbox' }, name: { value: 'Nom' }, value: { value: 'Ada' }, backendDOMNodeId: 9 },
      ],
    })
    await expect(run({ command: 'browser.snapshot', ...target })).resolves.toEqual({
      nodes: [
        { ref: 1, role: 'RootWebArea', name: 'Dev', depth: 0 },
        { ref: 7, role: 'button', name: 'Envoyer', depth: 1 },
        { ref: 9, role: 'textbox', name: 'Nom', value: 'Ada', depth: 1 },
      ],
      truncated: false,
    })
    expect(contents.debugger.attach).toHaveBeenCalledOnce()
  })

  it('refuse le débogueur quand DevTools est ouvert sur l’onglet', async () => {
    contents.isDevToolsOpened.mockReturnValue(true)
    await expect(run({ command: 'browser.snapshot', ...target })).rejects.toBeInstanceOf(CliForbiddenError)
    await expect(run({ command: 'browser.click', ...target, ref: 7 })).rejects.toBeInstanceOf(CliForbiddenError)
    expect(contents.debugger.attach).not.toHaveBeenCalled()
  })

  it('clique au centre du nœud, avec de vrais événements souris', async () => {
    commands['DOM.scrollIntoViewIfNeeded'] = () => ({})
    commands['DOM.getContentQuads'] = () => ({ quads: [[10, 20, 30, 20, 30, 40, 10, 40]] })
    commands['Input.dispatchMouseEvent'] = () => ({})
    await expect(run({ command: 'browser.click', ...target, ref: 7 })).resolves.toBeNull()
    const sent = contents.debugger.sendCommand.mock.calls
    expect(sent[0]).toEqual(['DOM.scrollIntoViewIfNeeded', { backendNodeId: 7 }])
    expect(sent.slice(2).map(([, params]) => params)).toEqual([
      { type: 'mouseMoved', x: 20, y: 30 },
      { type: 'mousePressed', x: 20, y: 30, button: 'left', clickCount: 1 },
      { type: 'mouseReleased', x: 20, y: 30, button: 'left', clickCount: 1 },
    ])
  })

  it('signale un nœud introuvable ou sans surface', async () => {
    commands['DOM.scrollIntoViewIfNeeded'] = () => { throw new Error('No node with given id found') }
    await expect(run({ command: 'browser.click', ...target, ref: 99 })).rejects.toBeInstanceOf(CliNotFoundError)
    commands['DOM.scrollIntoViewIfNeeded'] = () => ({})
    commands['DOM.getContentQuads'] = () => ({ quads: [] })
    await expect(run({ command: 'browser.click', ...target, ref: 99 })).rejects.toBeInstanceOf(CliNotFoundError)
    commands['DOM.focus'] = () => { throw new Error('No node with given id found') }
    await expect(run({ command: 'browser.type', ...target, ref: 99, text: 'x' })).rejects.toBeInstanceOf(CliNotFoundError)
  })

  it('saisit le texte dans le nœud qui reçoit le focus', async () => {
    commands['DOM.focus'] = () => ({})
    commands['Input.insertText'] = () => ({})
    await expect(run({ command: 'browser.type', ...target, ref: 9, text: 'Ada' })).resolves.toBeNull()
    expect(contents.debugger.sendCommand.mock.calls).toEqual([
      ['DOM.focus', { backendNodeId: 9 }],
      ['Input.insertText', { text: 'Ada' }],
    ])
  })

  it('lit le texte de la page, borné', async () => {
    await expect(run({ command: 'browser.text', ...target })).resolves.toEqual({ text: 'Bonjour\nmonde', truncated: false })
    contents.executeJavaScript.mockResolvedValueOnce('x'.repeat(100_001))
    await expect(run({ command: 'browser.text', ...target })).resolves.toMatchObject({ truncated: true })
  })

  it('évalue un script avec un délai qui coupe son exécution, et rend l’exception de la page', async () => {
    commands['Runtime.evaluate'] = ({ expression }) =>
      expression === 'throw 1' ? { result: {}, exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: 1' } } } : { result: { value: [1, 'a'] } }
    await expect(run({ command: 'browser.eval', ...target, script: '[1, "a"]' })).resolves.toEqual({ value: [1, 'a'] })
    expect(contents.debugger.sendCommand).toHaveBeenCalledWith('Runtime.evaluate', {
      expression: '[1, "a"]', returnByValue: true, awaitPromise: true, timeout: 10_000,
    })
    await expect(run({ command: 'browser.eval', ...target, script: 'throw 1' })).resolves.toEqual({ exception: 'Error: 1' })
    commands['Runtime.evaluate'] = () => ({ result: { value: 'x'.repeat(100_001) } })
    await expect(run({ command: 'browser.eval', ...target, script: 'long' })).rejects.toThrow()
  })

  it('signale le délai dépassé : script interrompu par Chromium ou promesse jamais résolue', async () => {
    vi.useFakeTimers()
    try {
      const timedOut = { exception: 'Délai de 10 s dépassé : script interrompu' }
      commands['Runtime.evaluate'] = () => new Promise(() => {})
      const pending = expect(run({ command: 'browser.eval', ...target, script: 'new Promise(() => {})' })).resolves.toEqual(timedOut)
      await vi.advanceTimersByTimeAsync(11_000)
      await pending
      commands['Runtime.evaluate'] = () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error('Internal error')), 10_000))
      const terminated = expect(run({ command: 'browser.eval', ...target, script: 'while (true) {}' })).resolves.toEqual(timedOut)
      await vi.advanceTimersByTimeAsync(10_000)
      await terminated
      commands['Runtime.evaluate'] = () => { throw new Error('Internal error') }
      await expect(run({ command: 'browser.eval', ...target, script: '1' })).rejects.toThrow('Internal error')
    } finally {
      vi.useRealTimers()
    }
  })

  it('écrit la capture dans le profil, lisible par l’utilisateur seul', async () => {
    const { path } = await run({ command: 'browser.screenshot', ...target }) as { path: string }
    expect(path).toBe(join(dir, 'captures', 't1.png'))
    expect(readFileSync(path, 'utf8')).toBe('png')
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(statSync(join(dir, 'captures')).mode & 0o777).toBe(0o700)
  })
})

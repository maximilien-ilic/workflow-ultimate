import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserTabs, Tab } from './views'

const handlers = new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>()
vi.mock('electron', () => ({
  app: { isPackaged: true },
  ipcMain: { handle: (channel: string, handler: never) => handlers.set(channel, handler) },
}))

const { registerElementPick } = await import('./pick')
const { rendererUrl } = await import('../shell/window')

const projectId = '123e4567-e89b-42d3-a456-426614174000'
const tabId = '323e4567-e89b-42d3-a456-426614174000'
const target = { tabId, projectId }
const event = { sender: {}, senderFrame: { url: rendererUrl(), parent: null } }
const BOX = [10.4, 20, 110.6, 20, 110.6, 60.2, 10.4, 60.2]

function fakeContents() {
  let attached = false
  const page = { box: BOX, viewport: { clientWidth: 1000, clientHeight: 800 }, size: { width: 202, height: 81 } }
  const resize = vi.fn(() => ({ isEmpty: () => false, toPNG: () => Buffer.from('réduite') }))
  const sent: [string, unknown][] = []
  const debug = Object.assign(new EventEmitter(), {
    isAttached: () => attached,
    attach: () => { attached = true },
    sendCommand: async (method: string, params: unknown) => {
      sent.push([method, params])
      if (method === 'DOM.getBoxModel') return { model: { border: page.box } }
      if (method === 'Page.getLayoutMetrics') return { cssVisualViewport: page.viewport }
      if (method === 'DOM.resolveNode') return { object: { objectId: 'o1' } }
      if (method === 'Runtime.evaluate') return { result: { objectId: 'body' } }
      if (method === 'DOM.describeNode') return { node: { backendNodeId: 9 } }
      if (method === 'Runtime.callFunctionOn' && (params as { functionDeclaration: string }).functionDeclaration.includes('scrollIntoView')) return { result: { objectId: 'next' } }
      if (method === 'Runtime.callFunctionOn') return { result: { value: { selector: '#save', text: 'Enregistrer' } } }
      return {}
    },
  })
  return Object.assign(new EventEmitter(), {
    sent,
    page,
    resize,
    debugger: debug,
    getURL: () => 'http://localhost:3000/',
    getZoomFactor: () => 2,
    isDestroyed: () => false,
    isDevToolsOpened: vi.fn(() => false),
    capturePage: vi.fn(async () => ({ isEmpty: () => false, toPNG: () => Buffer.from('png'), getSize: () => page.size, resize })),
  })
}

let contents: ReturnType<typeof fakeContents>
let dir: string
const focusApp = vi.fn()
let closeTab: (id: string) => void
let picks: ReturnType<typeof registerElementPick>
const tabs = {
  onClose: (listener: (id: string) => void) => { closeTab = listener },
  tab: (ref: { tabId: string; projectId: string }) =>
    ref.tabId === tabId && ref.projectId === projectId ? ({ view: { webContents: contents } } as unknown as Tab) : undefined,
} as BrowserTabs

const invoke = (channel: string, request: unknown) => handlers.get(channel)!(event, request)
const methods = () => contents.sent.map(([method]) => method)
const inspecting = () => vi.waitFor(() => expect(methods()).toContain('Overlay.setInspectMode'))
const click = () => contents.debugger.emit('message', {}, 'Overlay.inspectNodeRequested', { backendNodeId: 7 })

beforeEach(() => {
  contents = fakeContents()
  dir = mkdtempSync(join(tmpdir(), 'wu-pick-'))
  picks = registerElementPick(tabs, join(dir, 'captures'), focusApp)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('sélection d’un élément de page', () => {
  it('rend la ref, le sélecteur, le texte et une capture de l’élément cliqué', async () => {
    const picked = invoke('browser:pick', target)
    await inspecting()
    click()
    const element = await picked as { capture: string }
    expect(element).toMatchObject({ ref: 7, url: 'http://localhost:3000/', selector: '#save', text: 'Enregistrer' })
    expect(readFileSync(element.capture, 'utf8')).toBe('png')
    expect(statSync(element.capture).mode & 0o777).toBe(0o600)
    expect(contents.capturePage).toHaveBeenCalledWith({ x: 20, y: 40, width: 202, height: 81 })
    expect(methods()).toContain('Overlay.disable')
    expect(focusApp).toHaveBeenCalled()
    expect(methods()).not.toContain('Page.addScriptToEvaluateOnNewDocument')
    expect(contents.debugger.listenerCount('message')).toBe(0)
  })

  const pick = async () => {
    const picked = invoke('browser:pick', target)
    await inspecting()
    click()
    return picked as Promise<{ capture: string }>
  }

  it('ne capture que la partie visible d’un élément géant', async () => {
    contents.page.box = [-500, -20, 90_000, -20, 90_000, 70_000, -500, 70_000]
    await pick()
    expect(contents.capturePage).toHaveBeenCalledWith({ x: 0, y: 0, width: 2000, height: 1600 })
  })

  it('réduit une capture de plus de 2000 px de côté', async () => {
    contents.page.size = { width: 3840, height: 2000 }
    const { capture } = await pick()
    expect(contents.resize).toHaveBeenCalledWith({ width: 2000, height: 1042 })
    expect(readFileSync(capture, 'utf8')).toBe('réduite')
  })

  it('refuse un élément hors de la fenêtre au lieu de capturer toute la page', async () => {
    contents.page.box = [10, 900, 20, 900, 20, 950, 10, 950]
    await expect(pick()).rejects.toThrow('visible')
    expect(contents.capturePage).not.toHaveBeenCalled()
  })

  it.each([
    ['annulation', () => void invoke('browser:cancelPick', target)],
    ['navigation', () => void contents.emit('did-navigate')],
    ['détachement du débogueur', () => void contents.debugger.emit('detach')],
  ])('ne rend rien après une %s', async (_name, stop) => {
    const picked = invoke('browser:pick', target)
    await inspecting()
    stop()
    await expect(picked).resolves.toBeNull()
    expect(contents.capturePage).not.toHaveBeenCalled()
    expect(contents.debugger.listenerCount('message')).toBe(0)
  })

  it('refuse un onglet d’un autre projet ou avec DevTools ouvert', async () => {
    const otherProject = '223e4567-e89b-42d3-a456-426614174000'
    await expect(invoke('browser:pick', { tabId, projectId: otherProject })).resolves.toBeNull()
    expect(contents.sent).toEqual([])
    contents.isDevToolsOpened.mockReturnValue(true)
    await expect(invoke('browser:pick', target)).rejects.toThrow('DevTools')
  })

  it('nettoie les écouteurs si l’armement CDP échoue', async () => {
    const send = contents.debugger.sendCommand
    contents.debugger.sendCommand = async (method: string, params: unknown) => {
      if (method === 'Overlay.setInspectMode') throw new Error('CDP indisponible')
      return send(method, params)
    }
    await expect(invoke('browser:pick', target)).rejects.toThrow('CDP indisponible')
    expect(contents.debugger.listenerCount('message')).toBe(0)
    expect(contents.debugger.listenerCount('detach')).toBe(0)
    expect(contents.listenerCount('did-navigate')).toBe(0)
  })

  it('ne désactive pas une sélection plus récente', async () => {
    const first = invoke('browser:pick', target)
    await inspecting()
    const second = invoke('browser:pick', target)
    await vi.waitFor(() => expect(contents.debugger.listenerCount('message')).toBe(1))
    click()
    await expect(second).resolves.toMatchObject({ ref: 7 })
    await expect(first).resolves.toBeNull()
    expect(methods().filter((method) => method === 'Overlay.disable')).toHaveLength(1)
  })

  it('désactive l’inspecteur si la sélection courante échoue pendant un armement précédent', async () => {
    let resolveFirst!: () => void
    let rejectSecond!: (error: Error) => void
    const firstReply = new Promise<void>((resolve) => { resolveFirst = resolve })
    const secondReply = new Promise<void>((_resolve, reject) => { rejectSecond = reject })
    const send = contents.debugger.sendCommand
    contents.debugger.sendCommand = async (method: string, params: unknown) => {
      const reply = methods().includes('Overlay.setInspectMode') ? secondReply : firstReply
      const result = await send(method, params)
      if (method === 'Overlay.setInspectMode') await reply
      return result
    }

    const first = invoke('browser:pick', target)
    await inspecting()
    const second = invoke('browser:pick', target)
    await vi.waitFor(() => expect(methods().filter((method) => method === 'Overlay.setInspectMode')).toHaveLength(2))
    const failure = expect(second).rejects.toThrow('CDP indisponible')
    rejectSecond(new Error('CDP indisponible'))
    await failure
    resolveFirst()

    await expect(first).resolves.toBeNull()
    expect(methods().filter((method) => method === 'Overlay.disable')).toHaveLength(1)
    expect(methods().at(-1)).toBe('Overlay.disable')
    expect(contents.debugger.listenerCount('message')).toBe(0)
    expect(contents.debugger.listenerCount('detach')).toBe(0)
    expect(contents.listenerCount('did-navigate')).toBe(0)
  })

  describe('sélection au clavier', () => {
    const step = (value: number) => invoke('browser:pickStep', { ...target, step: value })

    it('surligne l’élément suivant puis valide celui-ci comme un clic', async () => {
      const picked = invoke('browser:pick', target)
      await inspecting()
      await step(1)
      expect(contents.sent).toContainEqual(['Overlay.highlightNode', expect.objectContaining({ backendNodeId: 9 })])
      await invoke('browser:pickConfirm', target)
      await expect(picked).resolves.toMatchObject({ ref: 9, selector: '#save' })
    })

    it('repart de l’élément surligné au pas suivant', async () => {
      const picked = invoke('browser:pick', target)
      await inspecting()
      await step(1)
      await step(-1)
      expect(contents.sent.filter(([method]) => method === 'DOM.resolveNode')).toEqual([['DOM.resolveNode', { backendNodeId: 9 }]])
      await invoke('browser:cancelPick', target)
      await expect(picked).resolves.toBeNull()
    })

    it('oublie l’élément surligné quand un pas échoue', async () => {
      const picked = invoke('browser:pick', target)
      await inspecting()
      await step(1)
      const send = contents.debugger.sendCommand
      contents.debugger.sendCommand = async (method: string, params: unknown) => {
        if (method === 'Runtime.callFunctionOn') throw new Error('nœud détaché')
        return send(method, params)
      }
      await expect(step(1)).rejects.toThrow('nœud détaché')
      contents.sent.length = 0
      await invoke('browser:pickConfirm', target)
      await invoke('browser:cancelPick', target)
      await expect(picked).resolves.toBeNull()
    })

    it('ne valide rien tant qu’aucun élément n’est surligné', async () => {
      const picked = invoke('browser:pick', target)
      await inspecting()
      await invoke('browser:pickConfirm', target)
      await invoke('browser:cancelPick', target)
      await expect(picked).resolves.toBeNull()
    })

    it('ignore un pas sans sélection en cours', async () => {
      await step(1)
      expect(contents.sent).toEqual([])
    })
  })

  describe('captures abandonnées', () => {
    it('supprime la capture quand une nouvelle sélection la remplace', async () => {
      const first = await pick()
      contents.sent.length = 0
      const second = await pick()
      await vi.waitFor(() => expect(existsSync(first.capture)).toBe(false))
      expect(existsSync(second.capture)).toBe(true)
    })

    it('supprime la capture à la fermeture de l’onglet', async () => {
      const { capture } = await pick()
      closeTab(tabId)
      await vi.waitFor(() => expect(existsSync(capture)).toBe(false))
    })

    it('garde la capture d’une note acceptée, même si la sélection suivante est abandonnée', async () => {
      const sent = await pick()
      picks.keepSent(`- capture : ${sent.capture}`)
      contents.sent.length = 0
      const abandoned = await pick()
      closeTab(tabId)
      await vi.waitFor(() => expect(existsSync(abandoned.capture)).toBe(false))
      expect(readFileSync(sent.capture, 'utf8')).toBe('png')
    })

    it('supprime la capture d’un brouillon annulé, sans toucher une note déjà envoyée', async () => {
      const sent = await pick()
      picks.keepSent(`- capture : ${sent.capture}`)
      contents.sent.length = 0
      const draft = await pick()
      await invoke('browser:discardPick', target)
      await vi.waitFor(() => expect(existsSync(draft.capture)).toBe(false))
      await invoke('browser:discardPick', target)
      expect(existsSync(sent.capture)).toBe(true)
    })

    it('supprime les brouillons restants à la sortie de l’appli', async () => {
      const { capture } = await pick()
      picks.discardAll()
      expect(existsSync(capture)).toBe(false)
    })
  })
})

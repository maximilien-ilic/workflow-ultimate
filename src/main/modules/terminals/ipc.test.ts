import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { whileRestoring } from '../projects/worktree-busy'

const handlers = new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>()
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: never) => handlers.set(channel, handler) },
  app: { isPackaged: true },
  BrowserWindow: class {},
}))
const { registerTerminalHandlers, shellEnv } = await import('./ipc')
const { rendererUrl } = await import('../shell/window')

describe('shellEnv', () => {
  it('ne transmet pas au shell les variables propres à Electron', () => {
    const env = shellEnv({
      PATH: '/bin',
      HOME: '/h',
      ELECTRON_RUN_AS_NODE: '1',
      ELECTRON_RENDERER_URL: 'x',
      GIT_DIR: '/autre/.git',
      GIT_WORK_TREE: '/autre',
      GIT_CONFIG_PARAMETERS: "'core.hooksPath'='/tmp/x'",
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'core.pager',
      GIT_CONFIG_VALUE_0: 'evil',
      GIT_EDITOR: 'vim',
      CHROME_DESKTOP: 'y',
    })
    expect(env).toEqual({
      PATH: '/bin',
      HOME: '/h',
      GIT_EDITOR: 'vim',
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      TERM_PROGRAM: 'workflow-ultimate',
    })
  })
})

it('retient les saisies PTY du worktree restauré et laisse les autres terminaux utilisables', async () => {
  const host = Object.assign(new EventEmitter(), { send: vi.fn() })
  const terminals = registerTerminalHandlers({ events: host, send: host.send } as never)
  const typed = vi.fn()
  terminals.onUserInput(typed)
  const sender = { send: vi.fn(), isDestroyed: () => false }
  const event = { sender, senderFrame: { url: rendererUrl(), parent: null } }
  const spawn = async (cwd: string) => {
    const id = crypto.randomUUID()
    const started = handlers.get('terminal:create')!(event, { id, cwd, cols: 80, rows: 24 })
    host.emit('event', { type: 'spawned', id, pid: 1 })
    await started
    return id
  }
  const id = await spawn('/tmp/restaure')
  const other = await spawn('/tmp/autre')
  const type = (id: string) => handlers.get('terminal:write')!(event, { id, data: 'Suite\r' })
  host.send.mockClear()

  await whileRestoring('/tmp/restaure', async () => {
    await expect(type(id)).rejects.toThrow(/restauré/)
    expect(() => terminals.writeConfirmed(id, sender as never, 'Suite')).toThrow(/restauré/)
    expect(host.send).not.toHaveBeenCalled()
    expect(typed).not.toHaveBeenCalled()
    await type(other)
  })
  await type(id)
  expect(host.send.mock.calls).toEqual([
    [{ type: 'write', id: other, data: 'Suite\r' }],
    [{ type: 'write', id, data: 'Suite\r' }],
  ])
})

describe('saisie de l’utilisateur', () => {
  it('prévient les écouteurs pour terminal:write, pas pour une écriture de l’appli', async () => {
    const host = Object.assign(new EventEmitter(), { send: vi.fn() })
    const terminals = registerTerminalHandlers({ events: host, send: host.send } as never)
    const typed = vi.fn()
    terminals.onUserInput(typed)
    const sender = { send: vi.fn(), isDestroyed: () => false }
    const event = { sender, senderFrame: { url: rendererUrl(), parent: null } }
    const id = crypto.randomUUID()
    const created = handlers.get('terminal:create')!(event, { id, cwd: '/tmp', cols: 80, rows: 24 })
    host.emit('event', { type: 'spawned', id, pid: 1 })
    await created
    await handlers.get('terminal:write')!(event, { id, data: 'oui\n' })
    expect(typed).toHaveBeenCalledExactlyOnceWith(id, 'oui\n')
    void terminals.writeConfirmed(id, sender as never, 'envoi programmé').catch(() => {})
    expect(typed).toHaveBeenCalledTimes(1)
  })

  it('n’écrit pas au PTY quand un écouteur refuse la saisie', async () => {
    const host = Object.assign(new EventEmitter(), { send: vi.fn() })
    const terminals = registerTerminalHandlers({ events: host, send: host.send } as never)
    terminals.onUserInput(() => { throw new Error('Point de reprise en cours') })
    const sender = { send: vi.fn(), isDestroyed: () => false }
    const event = { sender, senderFrame: { url: rendererUrl(), parent: null } }
    const id = crypto.randomUUID()
    const created = handlers.get('terminal:create')!(event, { id, cwd: '/tmp', cols: 80, rows: 24 })
    host.emit('event', { type: 'spawned', id, pid: 1 })
    await created
    host.send.mockClear()
    await expect(handlers.get('terminal:write')!(event, { id, data: 'Suite\r' })).rejects.toThrow(/Point de reprise/)
    expect(host.send).not.toHaveBeenCalled()
  })
})

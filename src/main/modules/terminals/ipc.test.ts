import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { whileRestoring } from '../projects/worktree-busy'

const handlers = new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>()
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: never) => handlers.set(channel, handler) },
  app: { isPackaged: true },
  BrowserWindow: class {},
}))
const { MAX_HELD_INPUT_CHARS, MAX_HOLD_MS, registerTerminalHandlers, shellEnv } = await import('./ipc')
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
})

const MAX_WRITE_CHARS = 65_536 // borne d’une écriture terminal:write

describe('saisie retenue pendant un point de reprise', () => {
  async function setup() {
    const host = Object.assign(new EventEmitter(), { send: vi.fn() })
    const terminals = registerTerminalHandlers({ events: host, send: host.send } as never)
    const typed = vi.fn()
    terminals.onUserInput(typed)
    const sender = { send: vi.fn(), isDestroyed: () => false }
    const event = { sender, senderFrame: { url: rendererUrl(), parent: null } }
    const spawn = async () => {
      const id = crypto.randomUUID()
      const created = handlers.get('terminal:create')!(event, { id, cwd: '/tmp', cols: 80, rows: 24 })
      host.emit('event', { type: 'spawned', id, pid: 1 })
      await created
      return id
    }
    const id = await spawn()
    const other = await spawn()
    const type = (target: string, data: string) => handlers.get('terminal:write')!(event, { id: target, data })
    host.send.mockClear()
    return { host, terminals, typed, id, other, type }
  }

  it('retient toute saisie, collage fragmenté ou interrompu compris, puis la rejoue dans l’ordre', async () => {
    const { host, terminals, typed, id, other, type } = await setup()
    const release = terminals.holdInput(id)
    const inputs = ['\x1b[200~première\rdeuxième\x1b[2', '01~', '\r', '\x1b[200~interrompu\r', 'Suite\r']
    for (const data of inputs) await expect(type(id, data)).resolves.toBeNull()
    await type(other, 'libre\r')
    expect(host.send.mock.calls).toEqual([[{ type: 'write', id: other, data: 'libre\r' }]])
    expect(typed).toHaveBeenCalledExactlyOnceWith(other, 'libre\r')

    host.send.mockClear()
    typed.mockClear()
    release()
    expect(host.send.mock.calls).toEqual(inputs.map((data) => [{ type: 'write', id, data }]))
    expect(typed.mock.calls).toEqual(inputs.map((data) => [id, data]))

    host.send.mockClear()
    await type(id, 'après')
    expect(host.send.mock.calls).toEqual([[{ type: 'write', id, data: 'après' }]])
  })

  it('refuse visiblement une saisie au-delà de la taille ou de la durée bornées', async () => {
    const clock = vi.spyOn(Date, 'now')
    try {
      clock.mockReturnValue(1_000)
      const { host, terminals, id, type } = await setup()
      const release = terminals.holdInput(id)
      const block = 'x'.repeat(MAX_WRITE_CHARS)
      for (let held = 0; held < MAX_HELD_INPUT_CHARS; held += block.length) await type(id, block)
      await expect(type(id, 'y')).rejects.toThrow(/point de reprise/)
      clock.mockReturnValue(1_000 + MAX_HOLD_MS + 1)
      await expect(type(id, '')).rejects.toThrow(/point de reprise/)
      release()
      expect(host.send).toHaveBeenCalledTimes(MAX_HELD_INPUT_CHARS / block.length)
    } finally {
      clock.mockRestore()
    }
  })
})

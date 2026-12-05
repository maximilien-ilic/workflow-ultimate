import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

const handlers = new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>()
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: never) => handlers.set(channel, fn) },
  app: {},
  BrowserWindow: class {},
}))
const { shellEnv, registerTerminalHandlers } = await import('./ipc')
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

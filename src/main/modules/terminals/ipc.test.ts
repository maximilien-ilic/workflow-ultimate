import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { chunksForWrite } from '../../../renderer/modules/terminals/chunks'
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

it('ajoute un avis interne au flux du PTY sans contrat IPC renderer', async () => {
  const host = Object.assign(new EventEmitter(), { send: vi.fn() })
  const terminals = registerTerminalHandlers({ events: host, send: host.send } as never)
  const sender = { send: vi.fn(), isDestroyed: () => false }
  const event = { sender, senderFrame: { url: rendererUrl(), parent: null } }
  const id = crypto.randomUUID()
  const started = handlers.get('terminal:create')!(event, { id, cwd: '/tmp', cols: 80, rows: 24 })
  host.emit('event', { type: 'spawned', id, pid: 1 })
  await started
  host.send.mockClear()

  terminals.appendNotice(id, 'Prompt initial non envoyé')

  expect(host.send).toHaveBeenCalledExactlyOnceWith({ type: 'notice', id, data: 'Prompt initial non envoyé' })
  expect(sender.send).not.toHaveBeenCalled()
})

it('arrête de force le groupe de processus du terminal, sans erreur s’il a déjà disparu', async ({ onTestFinished }) => {
  const host = Object.assign(new EventEmitter(), { send: vi.fn() })
  const terminals = registerTerminalHandlers({ events: host, send: host.send } as never)
  const event = { sender: { send: vi.fn(), isDestroyed: () => false }, senderFrame: { url: rendererUrl(), parent: null } }
  const id = crypto.randomUUID()
  const started = handlers.get('terminal:create')!(event, { id, cwd: '/tmp', cols: 80, rows: 24 })
  host.emit('event', { type: 'spawned', id, pid: 4242 })
  await started
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
    throw Object.assign(new Error('absent'), { code: 'ESRCH' })
  })
  onTestFinished(() => kill.mockRestore())

  terminals.forceKill(id)
  expect(kill).toHaveBeenCalledExactlyOnceWith(-4242, 'SIGKILL')
  host.emit('event', { type: 'exit', id, exitCode: 0, signal: null })
  terminals.forceKill(id)
  expect(kill).toHaveBeenCalledOnce()
})

it('signale un terminal vivant ouvert dans un worktree ou un de ses sous-dossiers', async () => {
  const host = Object.assign(new EventEmitter(), { send: vi.fn() })
  const terminals = registerTerminalHandlers({ events: host, send: host.send } as never)
  const sender = { send: vi.fn(), isDestroyed: () => false }
  const event = { sender, senderFrame: { url: rendererUrl(), parent: null } }
  const id = crypto.randomUUID()
  const started = handlers.get('terminal:create')!(event, { id, cwd: '/wt/vivant/src', cols: 80, rows: 24 })
  expect(terminals.hasOpenTerminal('/wt/vivant')).toBe(true)
  host.emit('event', { type: 'spawned', id, pid: 1 })
  await started

  expect(terminals.hasOpenTerminal('/wt/vivant')).toBe(true)
  expect(terminals.hasOpenTerminal('/wt/viv')).toBe(false)
  expect(terminals.hasOpenTerminal('/wt/autre')).toBe(false)
  host.emit('event', { type: 'exit', id, exitCode: 0 })
  expect(terminals.hasOpenTerminal('/wt/vivant')).toBe(false)
})

it('liste les terminaux ouverts avec leur dossier et leur processus', async () => {
  const host = Object.assign(new EventEmitter(), { send: vi.fn() })
  const terminals = registerTerminalHandlers({ events: host, send: host.send } as never)
  const event = { sender: { send: vi.fn(), isDestroyed: () => false }, senderFrame: { url: rendererUrl(), parent: null } }
  const id = crypto.randomUUID()
  const started = handlers.get('terminal:create')!(event, { id, cwd: '/wt/a', cols: 80, rows: 24 })
  host.emit('event', { type: 'spawned', id, pid: 42 })
  await started

  expect(terminals.list()).toEqual([{ id, cwd: '/wt/a', pid: 42 }])
  host.emit('event', { type: 'exit', id, exitCode: 0 })
  expect(terminals.list()).toEqual([{ id, cwd: '/wt/a', pid: null }])
  host.emit('event', { type: 'closed', id })
  expect(terminals.list()).toEqual([])
})

it('reconnaît un terminal ouvert par un lien symbolique ou un chemin non normalisé', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'wu-terminal-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const worktree = join(root, 'wt')
  mkdirSync(join(worktree, 'src'), { recursive: true })
  symlinkSync(worktree, join(root, 'lien'))
  const host = Object.assign(new EventEmitter(), { send: vi.fn() })
  const terminals = registerTerminalHandlers({ events: host, send: host.send } as never)
  const event = { sender: { send: vi.fn(), isDestroyed: () => false }, senderFrame: { url: rendererUrl(), parent: null } }
  const id = crypto.randomUUID()
  const started = handlers.get('terminal:create')!(event, { id, cwd: join(root, 'lien', 'src'), cols: 80, rows: 24 })
  host.emit('event', { type: 'spawned', id, pid: 1 })
  await started

  expect(terminals.hasOpenTerminal(worktree)).toBe(true)
  expect(terminals.hasOpenTerminal(join(root, 'lien'))).toBe(true)
  expect(terminals.hasOpenTerminal(worktree + '/src/..')).toBe(true)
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
    return { host, terminals, typed, id, other, type, sender }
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

  async function expectAbandoned(chunks: string[], prepare: () => void = () => {}) {
    const { host, terminals, typed, id, type } = await setup()
    const release = terminals.holdInput(id)
    await type(id, 'avant')
    prepare()
    const outcomes: boolean[] = []
    for (const chunk of chunks) outcomes.push(await type(id, chunk).then(() => true, () => false))
    expect(outcomes).toContain(false)
    await expect(type(id, '\r')).rejects.toThrow(/point de reprise/)
    release()
    expect(host.send).not.toHaveBeenCalled()
    expect(typed).not.toHaveBeenCalled()
    await type(id, 'après')
    expect(host.send.mock.calls).toEqual([[{ type: 'write', id, data: 'après' }]])
  }

  it('abandonne toute la saisie retenue quand un collage dépasse la taille, sans livraison partielle', async () => {
    const paste = '\x1b[200~' + 'x'.repeat(MAX_HELD_INPUT_CHARS + 1024) + '\x1b[201~'
    await expectAbandoned(chunksForWrite(paste))
  })

  it('abandonne toute la saisie retenue quand la capture dépasse la durée, sans livraison partielle', async () => {
    const clock = vi.spyOn(Date, 'now')
    try {
      await expectAbandoned(['\x1b[200~texte\x1b[201~'], () => clock.mockReturnValue(Date.now() + MAX_HOLD_MS + 1))
    } finally {
      clock.mockRestore()
    }
  })

  it('ferme un collage déjà commencé quand la retenue refuse la suite, puis la saisie ordinaire passe', async () => {
    const { host, terminals, typed, id, type } = await setup()
    await type(id, '\x1b[200~début')
    const release = terminals.holdInput(id)
    const rest = 'x'.repeat(MAX_HELD_INPUT_CHARS + 1024) + '\x1b[201~'
    for (const chunk of chunksForWrite(rest)) await type(id, chunk).catch(() => {})
    release()
    const writes = host.send.mock.calls.map(([message]) => message.data).join('')
    expect(writes).toBe('\x1b[200~début\x1b[201~')
    expect(typed).toHaveBeenLastCalledWith(id, '\x1b[201~')
    await type(id, 'après\r')
    expect(host.send).toHaveBeenLastCalledWith({ type: 'write', id, data: 'après\r' })
  })

  it('écarte une retenue déjà remplie dont la durée est dépassée, sans nouvelle frappe, et prévient le terminal', async () => {
    const { host, terminals, typed, id, type, sender } = await setup()
    const clock = vi.spyOn(Date, 'now')
    try {
      const release = terminals.holdInput(id)
      await type(id, 'commande\r')
      clock.mockReturnValue(Date.now() + MAX_HOLD_MS + 1)
      release()
    } finally {
      clock.mockRestore()
    }
    expect(host.send).not.toHaveBeenCalled()
    expect(typed).not.toHaveBeenCalled()
    expect(sender.send).toHaveBeenCalledWith('terminal:event', expect.objectContaining({ type: 'error', id }))
    await type(id, 'après')
    expect(host.send.mock.calls).toEqual([[{ type: 'write', id, data: 'après' }]])
  })

  it('ferme aussi un collage déjà commencé quand la retenue expirée est écartée au relâchement', async () => {
    const { host, terminals, typed, id, type } = await setup()
    await type(id, '\x1b[200~début')
    const clock = vi.spyOn(Date, 'now')
    try {
      const release = terminals.holdInput(id)
      await type(id, 'suite')
      clock.mockReturnValue(Date.now() + MAX_HOLD_MS + 1)
      release()
    } finally {
      clock.mockRestore()
    }
    expect(host.send.mock.calls.map(([message]) => message.data)).toEqual(['\x1b[200~début', '\x1b[201~'])
    expect(typed).toHaveBeenLastCalledWith(id, '\x1b[201~')
  })
})

describe('sortie des terminaux', () => {
  async function openTerminal() {
    const host = Object.assign(new EventEmitter(), { send: vi.fn() })
    const terminals = registerTerminalHandlers({ events: host, send: host.send } as never)
    const sender = { send: vi.fn(), isDestroyed: () => false }
    const event = { sender, senderFrame: { url: rendererUrl(), parent: null } }
    const id = crypto.randomUUID()
    const started = handlers.get('terminal:create')!(event, { id, cwd: '/tmp/sortie', cols: 80, rows: 24 })
    host.emit('event', { type: 'spawned', id, pid: 1 })
    await started
    return { host, terminals, id }
  }

  it('prévient les écouteurs de chaque morceau de sortie d’un terminal ouvert, dans l’ordre', async () => {
    const { host, terminals, id } = await openTerminal()
    const seen = vi.fn()
    terminals.onOutput(seen)
    host.emit('event', { type: 'data', id, data: 'un' })
    host.emit('event', { type: 'data', id, data: 'deux' })
    expect(seen.mock.calls).toEqual([[id, 'un'], [id, 'deux']])
  })

  it('ignore la sortie d’un terminal inconnu', async () => {
    const { host, terminals } = await openTerminal()
    const seen = vi.fn()
    terminals.onOutput(seen)
    host.emit('event', { type: 'data', id: crypto.randomUUID(), data: 'perdu' })
    expect(seen).not.toHaveBeenCalled()
  })
})

it('garde l’activité de chaque terminal et rejoue sa sortie pour la CLI', async () => {
  const host = Object.assign(new EventEmitter(), { send: vi.fn() })
  const terminals = registerTerminalHandlers({ events: host, send: host.send } as never)
  const event = { sender: { send: vi.fn(), isDestroyed: () => false }, senderFrame: { url: rendererUrl(), parent: null } }
  const id = crypto.randomUUID()
  expect(terminals.activity(id)).toBeUndefined()
  const started = handlers.get('terminal:create')!(event, { id, cwd: '/wt/a', cols: 80, rows: 24 })
  host.emit('event', { type: 'spawned', id, pid: 42 })
  await started
  const activity = terminals.activity(id)!

  const output = terminals.output(id)
  expect(host.send).toHaveBeenLastCalledWith({ type: 'replay', id })
  host.emit('event', { type: 'replay', id, data: 'salut', offset: 5 })
  await expect(output).resolves.toBe('salut')

  host.emit('event', { type: 'exit', id, exitCode: 0, signal: 9 })
  expect(activity).toMatchObject({ exitCode: 0, signal: 9 })
  host.emit('event', { type: 'closed', id })
  expect(terminals.activity(id)).toBeUndefined()
})

it('termine les terminaux perdus avec le pty-host', async () => {
  const host = Object.assign(new EventEmitter(), { send: vi.fn() })
  const terminals = registerTerminalHandlers({ events: host, send: host.send } as never)
  const event = { sender: { send: vi.fn(), isDestroyed: () => false }, senderFrame: { url: rendererUrl(), parent: null } }
  const id = crypto.randomUUID()
  const started = handlers.get('terminal:create')!(event, { id, cwd: '/wt/a', cols: 80, rows: 24 })
  host.emit('event', { type: 'spawned', id, pid: 42 })
  await started
  const activity = terminals.activity(id)!

  host.emit('restarted')
  expect(activity.exitCode).toBe(-1)
})

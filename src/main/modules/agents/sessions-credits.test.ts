import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chunksForWrite } from '../../../renderer/modules/terminals/chunks'
import { whileRestoring } from '../projects/worktree-busy'
import type { AgentSessions } from './sessions'

const handlers = new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>()
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: never) => handlers.set(channel, fn) },
  app: { isPackaged: true },
  BrowserWindow: class {},
}))
vi.mock('../shell/quick-launch', () => ({ quickLaunchWindowFor: vi.fn(), finishQuickLaunch: vi.fn() }))
const { registerAgentHandlers } = await import('./sessions')
const { openDatabase } = await import('../shell/db')
const { migrations } = await import('../shell/migrations')
const { rendererUrl } = await import('../shell/window')

const owner = { send: vi.fn(), isDestroyed: () => false }
const event = { sender: owner, senderFrame: { url: rendererUrl(), parent: null } }
const call = (channel: string, req: unknown) => handlers.get(channel)!(event, req)
const size = { cols: 80, rows: 24 }
const windows = [{ usedPercent: 50, resetsAt: null, windowMinutes: 300 }]

let dir: string
let configDir: string
let db: DatabaseSync
let agents: AgentSessions
const spawn = vi.fn()
const writeConfirmed = vi.fn()
const onUserInput = vi.fn()
const memory = vi.fn()
let emitOutput: (terminalId: string, data: string) => void = () => {}
const credits = { reportClaude: vi.fn(), claudeStatusLineIsUsers: vi.fn() }

beforeEach(() => {
  handlers.clear()
  spawn.mockReset().mockResolvedValue(1)
  writeConfirmed.mockReset().mockResolvedValue(undefined)
  memory.mockReset().mockResolvedValue(undefined)
  credits.reportClaude.mockReset()
  credits.claudeStatusLineIsUsers.mockReset()
  dir = mkdtempSync(join(tmpdir(), 'wu-sessions-credits-'))
  configDir = join(dir, 'claude-config')
  mkdirSync(configDir)
  vi.stubEnv('CLAUDE_CONFIG_DIR', configDir)
  db = openDatabase(join(dir, 'app.db'), migrations)
  agents = registerAgentHandlers(
    db,
    { spawn, writeConfirmed, onOutput: (listener) => { emitOutput = listener }, onExit: vi.fn(), onUserInput, holdInput: () => () => {}, appendNotice: vi.fn() },
    { notify: { node: '/n', script: '/s' }, socketPath: '/tmp/x.sock', bins: { 'claude-code': 'claude', codex: 'codex' }, managedSettings: join(dir, 'managed-settings.json'), credits, memory },
  )
})
afterEach(() => {
  vi.unstubAllEnvs()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const startClaude = async () =>
  (await call('agents:start', { terminalId: crypto.randomUUID(), cwd: dir, agent: 'claude-code', ...size })) as { id: string }
const settingsArg = () => {
  const args: string[] = spawn.mock.calls[0]![0].args
  return JSON.parse(args[args.indexOf('--settings') + 1]!)
}

it('ajoute sa barre d’état quand l’utilisateur n’en a pas', async () => {
  await startClaude()
  expect(settingsArg().statusLine).toBeDefined()
  expect(credits.claudeStatusLineIsUsers).not.toHaveBeenCalled()
})

it('ne remplace jamais la barre d’état de l’utilisateur', async () => {
  writeFileSync(join(configDir, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'ma-barre' } }))
  await startClaude()
  expect(settingsArg()).not.toHaveProperty('statusLine')
  expect(credits.claudeStatusLineIsUsers).toHaveBeenCalledOnce()
})

it('transmet le quota reçu de Claude, pas celui d’un autre agent', async () => {
  const { id } = await startClaude()
  agents.onSocketEvent({ agent: 'claude-code', sessionId: id, ts: 1, event: { type: 'rate-limits', windows } })
  expect(credits.reportClaude).toHaveBeenCalledExactlyOnceWith(windows)
})

it('refuse un lancement si la restauration démarre pendant la lecture du contexte', async () => {
  let contextReady!: () => void
  memory.mockReturnValueOnce(new Promise<void>((resolve) => { contextReady = resolve }))
  const starting = call('agents:start', { terminalId: crypto.randomUUID(), cwd: dir, agent: 'codex', prompt: 'Suite', ...size })
  expect(memory).toHaveBeenCalledOnce()

  await whileRestoring(dir, async () => {
    contextReady()
    await expect(starting).rejects.toThrow(/restauré/)
    expect(spawn).not.toHaveBeenCalled()
  })
})

it('envoie un prompt seulement à une session ouverte dans un état permis', async () => {
  const { id } = await startClaude()
  const hook = { agent: 'claude-code' as const, sessionId: id, ts: Date.now() }
  await expect(agents.sendPrompt(id, 'go', ['done'])).rejects.toThrow(/état « starting »/)
  await expect(agents.sendPrompt(crypto.randomUUID(), 'go', ['done'])).rejects.toThrow(/fermée/)
  agents.onSocketEvent({ ...hook, event: { type: 'turn-finished' } })
  await agents.sendPrompt(id, 'continue\x1b[201~\x9b31m', ['done'])
  expect(writeConfirmed).toHaveBeenCalledExactlyOnceWith(expect.any(String), owner, '\x1b[200~continue[201~31m\x1b[201~\r')
})

describe('réservation du tour', () => {
  const finished = (id: string) =>
    agents.onSocketEvent({ agent: 'claude-code', sessionId: id, ts: Date.now(), event: { type: 'turn-finished' } })
  const state = (id: string) => (db.prepare('SELECT state FROM agent_sessions WHERE id = ?').get(id) as { state: string }).state

  it('un second envoi ne voit pas « terminé » avant le hook suivant, même depuis la revue', async () => {
    const { id } = await startClaude()
    finished(id)
    await agents.sendPrompt(id, 'premier', ['done'])
    expect(state(id)).toBe('working')
    await expect(agents.sendPrompt(id, 'second', ['done'])).rejects.toThrow(/état « working »/)
    await expect(agents.writeReview(id, dir, owner as never, 'revue')).rejects.toThrow(/agent disponible/)
    expect(writeConfirmed).toHaveBeenCalledOnce()
  })

  it('une écriture refusée rend la session disponible', async () => {
    const { id } = await startClaude()
    finished(id)
    writeConfirmed.mockRejectedValueOnce(new Error('PTY fermé'))
    await expect(agents.sendPrompt(id, 'x', ['done'])).rejects.toThrow('PTY fermé')
    expect(state(id)).toBe('done')
  })

  it('une session déjà au travail garde son état si l’envoi échoue', async () => {
    const { id } = await startClaude()
    agents.onSocketEvent({ agent: 'claude-code', sessionId: id, ts: Date.now(), event: { type: 'prompt-submitted' } })
    writeConfirmed.mockRejectedValueOnce(new Error('PTY fermé'))
    await expect(agents.sendPrompt(id, 'x', ['working'])).rejects.toThrow('PTY fermé')
    expect(state(id)).toBe('working')
  })
})

describe('reprise d’une session qui a déjà repris', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())

  it('n’envoie pas si la session a émis un événement depuis la programmation', async () => {
    const { id } = await startClaude()
    const armedAt = Date.now()
    const allowed = ['starting', 'working', 'done', 'error'] as const
    vi.setSystemTime(armedAt + 1000)
    agents.onSocketEvent({ agent: 'claude-code', sessionId: id, ts: Date.now(), event: { type: 'activity', activity: 'code' } })
    await expect(agents.sendPrompt(id, 'continue', [...allowed], armedAt)).rejects.toThrow(/évolué/)
    expect(writeConfirmed).not.toHaveBeenCalled()
  })

  it('envoie quand la session est restée immobile depuis la programmation', async () => {
    const { id } = await startClaude()
    vi.setSystemTime(Date.now() + 1000)
    await agents.sendPrompt(id, 'continue', ['starting', 'working', 'done', 'error'], Date.now() - 500)
    expect(writeConfirmed).toHaveBeenCalledOnce()
  })
})

describe('reprise après un arrêt sur limite', () => {
  const startCodex = async () =>
    (await call('agents:start', { terminalId: crypto.randomUUID(), cwd: dir, agent: 'codex', ...size })) as { id: string }
  const codexEvent = (id: string, type: 'turn-finished' | 'error') =>
    agents.onSocketEvent({ agent: 'codex', sessionId: id, ts: Date.now(), event: { type } })
  const resumeStates = ['done', 'error'] as const
  const typing = () => onUserInput.mock.calls[0]![0] as (terminalId: string, data: string) => void

  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())

  it('refuse un prompt programmé pendant la restauration, même si le tour est terminé', async () => {
    const { id } = await startCodex()
    codexEvent(id, 'turn-finished')
    await whileRestoring(dir, async () => {
      await expect(agents.sendPrompt(id, 'Suite', ['done'])).rejects.toThrow(/restauré/)
      expect(agents.liveState(id)).toBe('done')
      expect(writeConfirmed).not.toHaveBeenCalled()
    })
    await agents.sendPrompt(id, 'Suite', ['done'])
    expect(writeConfirmed).toHaveBeenCalledOnce()
  })

  it('refuse la reprise programmée d’un agent en erreur pendant la restauration', async () => {
    const { id } = await startCodex()
    codexEvent(id, 'error')
    const armedAt = Date.now()
    vi.setSystemTime(armedAt + 1000)
    const resume = () => agents.sendPrompt(id, 'continue', [...resumeStates], armedAt)

    await whileRestoring(dir, async () => {
      await expect(resume()).rejects.toThrow(/restauré/)
      expect(agents.liveState(id)).toBe('error')
      expect(writeConfirmed).not.toHaveBeenCalled()
    })
    await resume()
    expect(writeConfirmed).toHaveBeenCalledOnce()
  })

  it('réserve le worktree dès l’envoi d’une reprise en erreur jusqu’à la fin du tour', async () => {
    const { id } = await startCodex()
    codexEvent(id, 'error')
    const armedAt = Date.now()
    vi.setSystemTime(armedAt + 1000)
    let confirm!: () => void
    writeConfirmed.mockReturnValueOnce(new Promise<void>((resolve) => { confirm = resolve }))

    const sent = agents.sendPrompt(id, 'continue', [...resumeStates], armedAt)
    expect(agents.hasActiveTurn(dir)).toBe(true)
    confirm()
    await sent
    expect(agents.hasActiveTurn(dir)).toBe(true)
    codexEvent(id, 'turn-finished')
    expect(agents.hasActiveTurn(dir)).toBe(false)
  })

  it('reprend une session arrêtée en erreur, une seule fois', async () => {
    const { id } = await startCodex()
    codexEvent(id, 'error')
    const armedAt = Date.now()
    vi.setSystemTime(armedAt + 1000)
    await agents.sendPrompt(id, 'continue', [...resumeStates], armedAt)
    expect(writeConfirmed).toHaveBeenCalledOnce()
    await expect(agents.sendPrompt(id, 'continue', [...resumeStates], armedAt)).rejects.toThrow(/évolué/)
    expect(writeConfirmed).toHaveBeenCalledOnce()
  })

  it('refuse si l’utilisateur a repris à la main dans le terminal, même sans hook de début de tour', async () => {
    const terminalId = crypto.randomUUID()
    const { id } = (await call('agents:start', { terminalId, cwd: dir, agent: 'codex', ...size })) as { id: string }
    codexEvent(id, 'turn-finished') // limite enregistrée comme « terminé »
    const armedAt = Date.now()
    vi.setSystemTime(armedAt + 1000)
    typing()(terminalId, 'Reprendre\r') // Codex n'émet rien avant la fin du nouveau tour.
    await expect(agents.sendPrompt(id, 'continue', [...resumeStates], armedAt)).rejects.toThrow(/état « working »/)
    expect(writeConfirmed).not.toHaveBeenCalled()
  })

  it('passe à « working » dès l’Entrée du premier prompt tapé dans le terminal', async () => {
    const terminalId = crypto.randomUUID()
    const { id } = (await call('agents:start', { terminalId, cwd: dir, agent: 'codex', ...size })) as { id: string }
    expect(agents.liveState(id)).toBe('starting')
    typing()(terminalId, 'Un prompt\r')
    expect(agents.liveState(id)).toBe('working')
  })

  it('garde « starting » après une Entrée à vide, puis passe à « working » avec un prompt tapé', async () => {
    const terminalId = crypto.randomUUID()
    const { id } = (await call('agents:start', { terminalId, cwd: dir, agent: 'codex', ...size })) as { id: string }
    typing()(terminalId, '\r')
    expect(agents.liveState(id)).toBe('starting')
    typing()(terminalId, 'Un prompt')
    typing()(terminalId, '\r')
    expect(agents.liveState(id)).toBe('working')
  })

  it.each(['\x1b[I', '\x1b[O', '\x1b[?1;2c', '\x1bOP'])('ne compte pas la séquence %j comme du texte saisi', async (sequence) => {
    const terminalId = crypto.randomUUID()
    const { id } = (await call('agents:start', { terminalId, cwd: dir, agent: 'codex', ...size })) as { id: string }
    typing()(terminalId, sequence)
    typing()(terminalId, '\r')
    expect(agents.liveState(id)).toBe('starting')
  })

  it('passe à « working » quand le prompt initial part par le PTY, jamais en argument', async () => {
    const terminalId = crypto.randomUUID()
    const { id } = (await call('agents:start', {
      terminalId, cwd: dir, agent: 'codex', prompt: 'Premier prompt', ...size,
    })) as { id: string }
    expect(agents.liveState(id)).toBe('starting')
    emitOutput(terminalId, '\x1b]7501;state=idle:app=codex\x1b\\')
    await vi.waitFor(() => expect(agents.liveState(id)).toBe('working'))
    codexEvent(id, 'turn-finished')
    expect(agents.liveState(id)).toBe('done')
  })

  it.for(['turn-finished', 'needs-input'] as const)(
    'garde l’état d’un hook %s reçu avant l’acquittement du PTY d’un lancement avec prompt',
    async (type) => {
      let acknowledge!: () => void
      spawn.mockReturnValueOnce(new Promise<number>((resolve) => { acknowledge = () => resolve(1) }))
      const started = call('agents:start', {
        terminalId: crypto.randomUUID(), cwd: dir, agent: 'codex', prompt: 'Premier prompt', ...size,
      })
      await vi.waitFor(() => expect(spawn).toHaveBeenCalled())
      const { id } = db.prepare('SELECT id FROM agent_sessions').get() as { id: string }
      agents.onSocketEvent({ agent: 'codex', sessionId: id, ts: Date.now(), event: { type } })
      const expected = type === 'turn-finished' ? 'done' : 'waiting'
      expect(agents.liveState(id)).toBe(expected)
      acknowledge()
      await started
      expect(agents.liveState(id)).toBe(expected)
    },
  )

  it('attend la fin d’un tour Codex manuel avant d’accepter un prompt programmé ordinaire', async () => {
    const terminalId = crypto.randomUUID()
    const { id } = (await call('agents:start', { terminalId, cwd: dir, agent: 'codex', ...size })) as { id: string }
    codexEvent(id, 'turn-finished')
    typing()(terminalId, 'Un brouillon')
    expect(agents.liveState(id)).toBe('done')
    typing()(terminalId, '\r')
    await expect(agents.sendPrompt(id, 'Suite programmée', ['done'])).rejects.toThrow(/état « working »/)
    expect(writeConfirmed).not.toHaveBeenCalled()

    codexEvent(id, 'turn-finished')
    await expect(agents.sendPrompt(id, 'Suite suivante', ['done'])).resolves.toBeUndefined()
    expect(writeConfirmed).toHaveBeenCalledOnce()
  })

  it.each([
    ['un collage long', '\x1b[200~' + 'a'.repeat(59_993) + '\rsuite du brouillon\x1b[201~', undefined],
    ['des délimiteurs fragmentés', '\x1b[200~ab\rsuite\x1b[201~', 3],
  ])('attend une Entrée après %s', async (_label, paste, max) => {
    const terminalId = crypto.randomUUID()
    const { id } = (await call('agents:start', { terminalId, cwd: dir, agent: 'codex', ...size })) as { id: string }
    codexEvent(id, 'turn-finished')
    const chunks = chunksForWrite(paste, max)
    expect(chunks.some((chunk) => chunk.endsWith('\r'))).toBe(true)
    for (const chunk of chunks) {
      typing()(terminalId, chunk)
      expect(agents.liveState(id)).toBe('done')
    }

    typing()(terminalId, '\x1b\r')
    expect(agents.liveState(id)).toBe('done')
    typing()(terminalId, '\r')
    expect(agents.liveState(id)).toBe('working')
  })

  it('revalide l’Entrée après un collage interrompu puis refermé par le main', async () => {
    const terminalId = crypto.randomUUID()
    const { id } = (await call('agents:start', { terminalId, cwd: dir, agent: 'codex', ...size })) as { id: string }
    codexEvent(id, 'turn-finished')
    typing()(terminalId, '\x1b[200~début')
    typing()(terminalId, '\x1b[201~')
    typing()(terminalId, '\r')
    expect(agents.liveState(id)).toBe('working')
  })

  it('soumet le prompt après Échap puis Entrée dans deux écritures', async () => {
    const terminalId = crypto.randomUUID()
    const { id } = (await call('agents:start', { terminalId, cwd: dir, agent: 'codex', ...size })) as { id: string }
    codexEvent(id, 'turn-finished')
    typing()(terminalId, '\x1b')
    expect(agents.liveState(id)).toBe('done')
    typing()(terminalId, '\r')
    expect(agents.liveState(id)).toBe('working')
  })

  it('refuse une session qui travaille', async () => {
    const { id } = await startCodex()
    agents.onSocketEvent({ agent: 'codex', sessionId: id, ts: Date.now(), event: { type: 'prompt-submitted' } })
    await expect(agents.sendPrompt(id, 'continue', [...resumeStates], 0)).rejects.toThrow(/état « working »/)
  })
})

it('transmet le compte de la session avec ses limites Claude', async () => {
  const account = crypto.randomUUID()
  const accountAgents = registerAgentHandlers(
    db,
    { spawn, writeConfirmed, onOutput: vi.fn(), onExit: vi.fn(), onUserInput, holdInput: () => () => {}, appendNotice: vi.fn() },
    { notify: { node: '/n', script: '/s' }, socketPath: '/tmp/x.sock', bins: { 'claude-code': 'claude', codex: 'codex' }, managedSettings: join(dir, 'managed-settings.json'), credits, memory,
      accountEnv: () => ({ CLAUDE_CONFIG_DIR: configDir }), accounts: () => ({ 'claude-code': [{ id: account, name: 'B' }], codex: [] }) },
  )
  const { id } = (await call('agents:start', { terminalId: crypto.randomUUID(), cwd: dir, agent: 'claude-code', account, ...size })) as { id: string }
  accountAgents.onSocketEvent({ agent: 'claude-code', sessionId: id, ts: 1, event: { type: 'rate-limits', windows } })
  expect(credits.reportClaude).toHaveBeenCalledExactlyOnceWith(windows, account)
})

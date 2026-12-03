import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessions } from './sessions'

const handlers = new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>()
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: never) => handlers.set(channel, fn) },
  app: { isPackaged: true },
  BrowserWindow: class {},
}))
vi.mock('../shell/quick-launch', () => ({ quickLaunchWindowFor: vi.fn(), finishQuickLaunch: vi.fn() }))
const { registerAgentHandlers, pastedPrompt } = await import('./sessions')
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
const credits = { reportClaude: vi.fn(), claudeStatusLineIsUsers: vi.fn() }

beforeEach(() => {
  handlers.clear()
  spawn.mockReset().mockResolvedValue(1)
  writeConfirmed.mockReset().mockResolvedValue(undefined)
  credits.reportClaude.mockReset()
  credits.claudeStatusLineIsUsers.mockReset()
  dir = mkdtempSync(join(tmpdir(), 'wu-sessions-credits-'))
  configDir = join(dir, 'claude-config')
  mkdirSync(configDir)
  vi.stubEnv('CLAUDE_CONFIG_DIR', configDir)
  db = openDatabase(join(dir, 'app.db'), migrations)
  agents = registerAgentHandlers(
    db,
    { spawn, writeConfirmed, onExit: vi.fn() },
    { notify: { node: '/n', script: '/s' }, socketPath: '/tmp/x.sock', bins: { 'claude-code': 'claude', codex: 'codex' }, credits },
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

it('envoie un prompt seulement à une session ouverte dans un état permis', async () => {
  const { id } = await startClaude()
  const hook = { agent: 'claude-code' as const, sessionId: id, ts: Date.now() }
  await expect(agents.sendPrompt(id, 'go', ['done'])).rejects.toThrow(/état « starting »/)
  await expect(agents.sendPrompt(crypto.randomUUID(), 'go', ['done'])).rejects.toThrow(/fermée/)
  agents.onSocketEvent({ ...hook, event: { type: 'turn-finished' } })
  await agents.sendPrompt(id, 'continue\x1b[201~', ['done'])
  expect(writeConfirmed).toHaveBeenCalledExactlyOnceWith(expect.any(String), owner, pastedPrompt('continue[201~'))
})

it('retire les caractères de contrôle d’un prompt collé', () => {
  expect(pastedPrompt('a\nb\tc\x1b\x07')).toBe('\x1b[200~a\nb\tc\x1b[201~\r')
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

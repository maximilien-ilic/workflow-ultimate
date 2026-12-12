import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { AgentHookId } from '../../../shared/agent-hooks'
import type { AgentSessions } from './sessions'
import { startAgentSocket, type AgentSocketEvent } from './socket'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { whileRestoring } from '../projects/worktree-busy'

const handlers = new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>()
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: never) => handlers.set(channel, fn) },
  app: { isPackaged: true },
  BrowserWindow: class {},
}))
vi.mock('../shell/quick-launch', () => ({ quickLaunchWindowFor: vi.fn(), finishQuickLaunch: vi.fn() }))
const { quickLaunchWindowFor, finishQuickLaunch } = await import('../shell/quick-launch')
const { registerAgentHandlers } = await import('./sessions')
const { PROMPT_READY_TIMEOUT_MS, PROMPT_WAIT_NOTICE_MS } = await import('./initial-prompt')
const { openDatabase } = await import('../shell/db')
const { migrations } = await import('../shell/migrations')
const { rendererUrl } = await import('../shell/window')
const { registerAgentQueue } = await import('../orchestration/agent-queue-ipc')

const event = {
  sender: { send: vi.fn(), isDestroyed: () => false },
  senderFrame: { url: rendererUrl(), parent: null },
}
const call = (channel: string, req: unknown) => handlers.get(channel)!(event, req)
const size = { cols: 80, rows: 24 }

let dir: string
let claudeConfig: string
const managedSettings = () => join(dir, 'managed-settings.json') // jamais le vrai /etc/claude-code
let db: DatabaseSync
const spawn = vi.fn()
const writeConfirmed = vi.fn()
let emitOutput: (terminalId: string, data: string) => void = () => {}
const release = vi.fn()
const holdInput = vi.fn(() => release)
const appendNotice = vi.fn()
const onStateChange = vi.fn()
const onResumedTurnEnd = vi.fn()
const captureCheckpoint = vi.fn<(id: string) => Promise<void>>()
let agents: AgentSessions
let terminalExited: (terminalId: string, code: number) => void
function setupAgents(capture?: typeof captureCheckpoint) {
  return registerAgentHandlers(
    db,
    {
      spawn,
      writeConfirmed,
      onOutput: (listener) => { emitOutput = listener },
      onExit: (listener) => { terminalExited = listener },
      onUserInput: () => {},
      holdInput,
      appendNotice,
    },
    {
      notify: { node: '/n', script: '/s' },
      socketPath: '/tmp/x.sock',
      onStateChange,
      onResumedTurnEnd,
      bins: { 'claude-code': 'claude', codex: 'codex' },
      managedSettings: managedSettings(),
      ...(capture && { captureCheckpoint: capture }),
    },
  )
}
beforeEach(() => {
  handlers.clear()
  spawn.mockReset()
  writeConfirmed.mockReset()
  release.mockReset()
  holdInput.mockClear()
  onStateChange.mockReset()
  onResumedTurnEnd.mockReset()
  captureCheckpoint.mockReset()
  vi.mocked(quickLaunchWindowFor).mockReset()
  vi.mocked(finishQuickLaunch).mockReset()
  dir = mkdtempSync(join(tmpdir(), 'wu-sessions-'))
  // Jamais le vrai ~/.claude : l'appli y lit seulement disableAllHooks, ici un dossier de test.
  claudeConfig = join(dir, 'claude-config')
  mkdirSync(claudeConfig)
  vi.stubEnv('CLAUDE_CONFIG_DIR', claudeConfig)
  vi.stubEnv('CODEX_HOME', join(dir, 'codex-home'))
  db = openDatabase(join(dir, 'app.db'), migrations)
  agents = setupAgents()
})

it('liste les sessions reprenables sans divulguer les identifiants des CLI', async () => {
  spawn.mockResolvedValue(1)
  const start = (agent: 'claude-code' | 'codex', terminalId = crypto.randomUUID()) =>
    call('agents:start', { terminalId, cwd: dir, agent, ...size }) as Promise<{ id: string }>
  const claudeTerminal = crypto.randomUUID()
  const codexTerminal = crypto.randomUUID()
  const claude = await start('claude-code', claudeTerminal)
  const codex = await start('codex', codexTerminal)
  await start('claude-code')
  await expect(call('agents:resumable', {})).resolves.toEqual([])
  terminalExited(claudeTerminal, 0)
  terminalExited(codexTerminal, 0)
  await expect(call('agents:resumable', {})).resolves.toMatchObject([{ id: claude.id, terminalId: null }])
  db.prepare('UPDATE agent_sessions SET external_id = ? WHERE id = ?').run('private-thread', codex.id)
  const result = await call('agents:resumable', {})
  expect(result).toEqual(expect.arrayContaining([expect.objectContaining({ id: codex.id })]))
  expect(JSON.stringify(result)).not.toContain('private-thread')
})

describe('vision du projet transmise au lancement', () => {
  const MISSION = '## Vision\nUn atelier clair.\n\n## Anti-vision\nUne usine à gaz lente.\n'
  const IDLE = '\x1b]7501;state=idle:app=codex\x1b\\'
  // La vision part dans le collage initial (jamais en argument) : on rend l'invite atteignable et on lit ce qui est collé.
  const startAndPaste = async (agent: 'claude-code' | 'codex', prompt: string) => {
    const terminalId = crypto.randomUUID()
    await call('agents:start', { terminalId, cwd: dir, agent, prompt, ...size })
    expect(JSON.stringify(spawn.mock.lastCall![0].args)).not.toContain('atelier')
    emitOutput(terminalId, IDLE)
    await vi.waitFor(() => expect(writeConfirmed).toHaveBeenCalledOnce())
    return (writeConfirmed.mock.lastCall![2] as string).slice('\x1b[200~'.length, -'\x1b[201~\r'.length)
  }

  beforeEach(() => {
    mkdirSync(join(dir, 'docs'))
    writeFileSync(join(dir, 'docs', 'MISSION.md'), MISSION)
    spawn.mockResolvedValue(1)
  })

  it.each(['claude-code', 'codex'] as const)('place vision et anti-vision avant le prompt de %s', async (agent) => {
    const prompt = await startAndPaste(agent, 'Corriger le bug')
    expect(prompt).toContain('Un atelier clair.')
    expect(prompt).toContain('Une usine à gaz lente.')
    expect(prompt.indexOf('Une usine à gaz lente.')).toBeLessThan(prompt.indexOf('Corriger le bug'))
    expect(prompt.endsWith('Corriger le bug')).toBe(true)
  })

  it('ne transmet aucun caractère de contrôle de la mission à l’agent', async () => {
    writeFileSync(join(dir, 'docs', 'MISSION.md'), '## Vision\nUn \u0000atelier\u001b[31m clair\n')
    const prompt = await startAndPaste('codex', 'Corriger')
    expect(prompt).toContain('Un atelier[31m clair')
    expect(prompt).not.toContain('\u0000')
    expect(prompt).not.toContain('\u001b')
  })

  it('ne change rien sans fichier de mission', async () => {
    rmSync(join(dir, 'docs'), { recursive: true })
    expect(await startAndPaste('claude-code', 'Seul')).toBe('Seul')
  })

  it('n’ajoute aucun prompt sans prompt initial', async () => {
    const terminalId = crypto.randomUUID()
    await call('agents:start', { terminalId, cwd: dir, agent: 'claude-code', ...size })
    emitOutput(terminalId, IDLE)
    expect(writeConfirmed).not.toHaveBeenCalled()
  })
})

it('retrouve une session reprenable au-delà des 200 plus récentes quand son id est demandé', async () => {
  const insert = db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'claude-code', ?, 'done', ?, ?)")
  for (let at = 0; at <= 200; at++) insert.run(`s${at}`, dir, at, at)
  const list = (await call('agents:resumable', {})) as { id: string }[]
  expect(list).toHaveLength(200)
  expect(list.map(({ id }) => id)).not.toContain('s0')
  await expect(call('agents:resumable', { sessionId: 's0' })).resolves.toMatchObject([{ id: 's0' }])
  await expect(call('agents:resumable', { sessionId: 'inconnue' })).resolves.toEqual([])
})

it('publie la transition avec le terminal associé et ignore les états répétés', async () => {
  spawn.mockResolvedValue(1)
  const terminalId = crypto.randomUUID()
  const session = (await call('agents:start', { terminalId, cwd: dir, agent: 'claude-code', ...size })) as {
    id: string
  }
  const hook = { agent: 'claude-code' as const, sessionId: session.id, ts: Date.now() }
  agents.onSocketEvent({ ...hook, event: { type: 'needs-input' } })
  agents.onSocketEvent({ ...hook, event: { type: 'needs-input' } })
  expect(onStateChange).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      id: session.id,
      terminalId,
      state: 'waiting',
    }),
  )
})

it('retrouve la session vivante d’un identifiant de hook, et rien après la fin du processus', async () => {
  spawn.mockResolvedValue(1)
  const terminalId = crypto.randomUUID()
  const { id } = await call('agents:start', { terminalId, cwd: dir, agent: 'claude-code', ...size }) as { id: string }

  expect(agents.sessionByHook(id)).toMatchObject({ id, cwd: dir, agent: 'claude-code', terminalId })
  expect(agents.sessionByHook(crypto.randomUUID())).toBeUndefined()
  terminalExited(terminalId, 0)
  expect(agents.sessionByHook(id)).toBeUndefined()
})

it('nettoie une session terminée et permet sa reprise si le callback desktop échoue', async () => {
  spawn.mockResolvedValue(1)
  const terminalId = crypto.randomUUID()
  const { id } = await call('agents:start', { terminalId, cwd: dir, agent: 'claude-code', ...size }) as { id: string }
  onStateChange.mockImplementationOnce(() => { throw new Error('Notification indisponible') })
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    expect(() => terminalExited(terminalId, 0)).not.toThrow()
    expect(agents.sessionAgent(id)).toBeUndefined()
    await expect(call('agents:resume', { sessionId: id, terminalId, ...size })).resolves.toMatchObject({
      id, terminalId, state: 'starting',
    })
    expect(log).toHaveBeenCalled()
  } finally {
    log.mockRestore()
  }
})

it('attache la sortie dans la fenêtre principale même si l’agent du lanceur termine avant la réponse', async () => {
  const terminalId = crypto.randomUUID()
  const mainContents = { send: vi.fn(), isDestroyed: () => false }
  const mainWindow = {
    webContents: mainContents,
    isDestroyed: () => false,
    isMinimized: () => false,
    show: vi.fn(),
    focus: vi.fn(),
  }
  const launcher = { getParentWindow: () => mainWindow }
  vi.mocked(quickLaunchWindowFor).mockReturnValueOnce(launcher as never)
  spawn.mockImplementationOnce(async () => {
    terminalExited(terminalId, 0)
    return 1
  })

  const result = await call('agents:start', { terminalId, cwd: dir, agent: 'claude-code', ...size })
  expect(result).toMatchObject({ state: 'done', terminalId: null })
  expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ owner: mainContents }))
  expect(finishQuickLaunch).toHaveBeenCalledExactlyOnceWith(
    launcher,
    mainWindow,
    expect.objectContaining({ terminalId, state: 'done' }),
  )
})

it('remet un message de revue uniquement à un agent disponible dans le même worktree', async () => {
  spawn.mockResolvedValue(1)
  const terminalId = crypto.randomUUID()
  const session = (await call('agents:start', { terminalId, cwd: dir, agent: 'claude-code', ...size })) as { id: string }
  const owner = event.sender as never
  const message = 'Commentaires'
  await expect(agents.writeReview(session.id, dir, owner, message)).rejects.toThrow(/agent disponible/)
  const hook = { agent: 'claude-code' as const, sessionId: session.id, ts: Date.now() }
  agents.onSocketEvent({ ...hook, event: { type: 'prompt-submitted' } })
  agents.onSocketEvent({ ...hook, event: { type: 'turn-finished' } })
  await expect(agents.writeReview(session.id, '/autre', owner, message)).rejects.toThrow(/agent disponible/)
  await expect(agents.writeReview(session.id, dir, {} as never, message)).rejects.toThrow(/agent disponible/)
  expect(writeConfirmed).not.toHaveBeenCalled()
  await agents.writeReview(session.id, dir, owner, message)
  expect(writeConfirmed).toHaveBeenCalledExactlyOnceWith(terminalId, owner, message)
})
it('interrompt le tour d’une session ouverte par Échap dans son terminal', async () => {
  spawn.mockResolvedValue(1)
  const terminalId = crypto.randomUUID()
  const session = (await call('agents:start', { terminalId, cwd: dir, agent: 'claude-code', ...size })) as { id: string }
  await agents.interrupt(session.id)
  expect(writeConfirmed).toHaveBeenCalledExactlyOnceWith(terminalId, event.sender, '\x1b')
  await expect(agents.interrupt(crypto.randomUUID())).rejects.toThrow(/Session fermée/)
})

describe('envoi d’un prompt en file', () => {
  const hookFor = (id: string) => ({ agent: 'claude-code' as const, sessionId: id, ts: Date.now() })
  async function startClaude(cwd = dir) {
    spawn.mockResolvedValue(1)
    const terminalId = crypto.randomUUID()
    const { id } = (await call('agents:start', { terminalId, cwd, agent: 'claude-code', ...size })) as { id: string }
    return { id, terminalId, hook: hookFor(id) }
  }

  it.for([false, true])('libère la file après la capture (échec : %s), indépendamment des autres worktrees', async (fails, { onTestFinished }) => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => { log.mockRestore() })
    let finish!: () => void
    let fail!: (error: Error) => void
    const snapshot = new Promise<void>((resolve, reject) => {
      finish = resolve
      fail = reject
    })
    captureCheckpoint.mockImplementationOnce(() => snapshot).mockResolvedValue(undefined)
    agents = setupAgents(captureCheckpoint)
    const queue = registerAgentQueue(db, agents)
    const first = await startClaude()
    const other = await startClaude(join(dir, 'autre'))
    queue.add(first.id, 'Suite')
    queue.add(other.id, 'Indépendant')

    agents.onSocketEvent({ ...first.hook, event: { type: 'turn-finished' } })
    await queue.flush()
    expect(writeConfirmed).not.toHaveBeenCalled()
    expect(captureCheckpoint).toHaveBeenCalledExactlyOnceWith(first.id)

    agents.onSocketEvent({ ...other.hook, event: { type: 'turn-finished' } })
    await vi.waitFor(() => expect(queue.list()).toMatchObject([{ sessionId: first.id }]))
    expect(writeConfirmed).toHaveBeenCalledExactlyOnceWith(other.terminalId, event.sender, '\x1b[200~Indépendant\x1b[201~\r')

    if (fails) fail(new Error('Git indisponible'))
    else finish()
    await vi.waitFor(() => expect(queue.list()).toEqual([]))
    expect(writeConfirmed).toHaveBeenCalledTimes(2)
    expect(writeConfirmed).toHaveBeenLastCalledWith(first.terminalId, event.sender, '\x1b[200~Suite\x1b[201~\r')
  })

  it.for([false, true])('retient la saisie du terminal pendant la capture (échec : %s), une seule fois pour deux captures', async (fails, { onTestFinished }) => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => { log.mockRestore() })
    const settle: Array<() => void> = []
    captureCheckpoint.mockImplementation(() => new Promise<void>((resolve, reject) => {
      settle.push(() => (fails ? reject(new Error('Git indisponible')) : resolve()))
    }))
    agents = setupAgents(captureCheckpoint)
    const first = await startClaude()
    await startClaude(join(dir, 'autre'))

    agents.onSocketEvent({ ...first.hook, event: { type: 'turn-finished' } })
    agents.onSocketEvent({ ...first.hook, event: { type: 'prompt-submitted' } })
    agents.onSocketEvent({ ...first.hook, event: { type: 'turn-finished' } })
    expect(holdInput).toHaveBeenCalledExactlyOnceWith(first.terminalId)
    settle[0]!()
    await vi.waitFor(() => expect(captureCheckpoint).toHaveBeenCalledTimes(2))
    expect(release).not.toHaveBeenCalled()
    settle[1]!()
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce())
  })

  it.each([
    ['démarre', []],
    ['travaille', ['prompt-submitted']],
    ['attend une autorisation', ['prompt-submitted', 'needs-input']],
    ['est en erreur', ['prompt-submitted', 'error']],
  ] as const)('n’écrit jamais quand l’agent %s', async (_label, events) => {
    const { id, hook } = await startClaude()
    for (const type of events) agents.onSocketEvent({ ...hook, event: { type } })
    expect(agents.hasActiveTurn(dir)).toBe(events.at(-1) !== 'error')
    await expect(agents.writePrompt(id, 'Suite')).rejects.toThrow(/agent disponible/)
    expect(writeConfirmed).not.toHaveBeenCalled()
  })

  describe('reprise depuis l’état « erreur »', () => {
    async function resumeFromError() {
      const started = await startClaude()
      agents.onSocketEvent({ ...started.hook, event: { type: 'error' } })
      await agents.sendPrompt(started.id, 'Continue', ['error'])
      return started
    }

    it.each([
      ['normalement', 'turn-finished', 'done'],
      ['en échec', 'error', 'error'],
    ] as const)('annonce la fin de son tour quand elle se termine %s', async (_label, type, result) => {
      const { id, hook } = await resumeFromError()
      expect(onResumedTurnEnd).not.toHaveBeenCalled()
      agents.onSocketEvent({ ...hook, event: { type } })
      expect(onResumedTurnEnd).toHaveBeenCalledExactlyOnceWith(id, result)
      expect(agents.liveState(id)).toBe('error')
    })

    it('annonce une fin en erreur quand le CLI quitte pendant la reprise', async () => {
      const { id, terminalId } = await resumeFromError()
      terminalExited(terminalId, 1)
      expect(onResumedTurnEnd).toHaveBeenCalledExactlyOnceWith(id, 'error')
    })

    it('n’annonce rien pour un événement tardif sans reprise envoyée', async () => {
      const { hook } = await startClaude()
      agents.onSocketEvent({ ...hook, event: { type: 'error' } })
      agents.onSocketEvent({ ...hook, event: { type: 'turn-finished' } })
      expect(onResumedTurnEnd).not.toHaveBeenCalled()
    })

    it('n’annonce rien pour l’événement d’une autre session', async () => {
      const first = await resumeFromError()
      const other = await startClaude()
      agents.onSocketEvent({ ...other.hook, event: { type: 'turn-finished' } })
      expect(onResumedTurnEnd).not.toHaveBeenCalledWith(first.id, expect.anything())
    })
  })

  it('écrit une fois par fin de tour, même si deux tours se terminent dans la même milliseconde', async ({ onTestFinished }) => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now())
    onTestFinished(() => { clock.mockRestore() })
    const { id, terminalId, hook } = await startClaude()
    agents.onSocketEvent({ ...hook, event: { type: 'turn-finished' } })
    expect(agents.liveState(id)).toBe('done')
    expect(agents.promptable(id)).toBe(true)
    await agents.writePrompt(id, 'Premier')
    expect(agents.promptable(id)).toBe(false)
    expect(writeConfirmed).toHaveBeenCalledExactlyOnceWith(terminalId, event.sender, 'Premier')
    await expect(agents.writePrompt(id, 'Second')).rejects.toThrow(/agent disponible/)
    agents.onSocketEvent({ ...hook, event: { type: 'prompt-submitted' } })
    agents.onSocketEvent({ ...hook, event: { type: 'turn-finished' } })
    await expect(agents.writePrompt(id, 'Second')).resolves.toBeUndefined()
  })

  it('retient la file et refuse les commentaires pour un agent ouvert pendant la restauration', async () => {
    const { id, terminalId, hook } = await startClaude()
    agents.onSocketEvent({ ...hook, event: { type: 'turn-finished' } })
    await whileRestoring(dir, async () => {
      await expect(agents.writePrompt(id, 'Suite')).rejects.toThrow(/restauré/)
      await expect(agents.writeReview(id, dir, event.sender as never, 'Revue')).rejects.toThrow(/restauré/)
      expect(agents.promptable(id)).toBe(false)
      expect(writeConfirmed).not.toHaveBeenCalled()
    })
    expect(agents.promptable(id)).toBe(true)
    await agents.writePrompt(id, 'Suite')
    expect(writeConfirmed).toHaveBeenCalledExactlyOnceWith(terminalId, event.sender, 'Suite')
  })

  it('réserve le tour avant la confirmation du PTY : revue et file ne s’écrivent pas en même temps', async () => {
    const { id, hook } = await startClaude()
    agents.onSocketEvent({ ...hook, event: { type: 'turn-finished' } })
    expect(agents.hasActiveTurn(dir)).toBe(false)
    let refuse!: (error: Error) => void
    writeConfirmed.mockReturnValueOnce(new Promise<void>((_resolve, reject) => { refuse = reject }))
    const first = agents.writePrompt(id, 'File')
    expect(agents.hasActiveTurn(dir)).toBe(true)
    expect(agents.promptable(id)).toBe(false)
    await expect(agents.writeReview(id, dir, event.sender as never, 'Revue')).rejects.toThrow(/agent disponible/)
    await expect(agents.writePrompt(id, 'Autre')).rejects.toThrow(/agent disponible/)
    refuse(new Error('PTY refusé'))
    await expect(first).rejects.toThrow('PTY refusé')
    expect(agents.hasActiveTurn(dir)).toBe(false)
    expect(agents.promptable(id)).toBe(true)
    await expect(agents.writeReview(id, dir, event.sender as never, 'Revue')).resolves.toBeUndefined()
    expect(writeConfirmed).toHaveBeenCalledTimes(2)
  })

  it('reconnaît un tour en cours lancé par un lien symbolique vers le worktree', async () => {
    const link = join(dir, 'lien')
    symlinkSync(dir, link)
    await startClaude(link)
    expect(agents.hasActiveTurn(dir)).toBe(true)
  })

  it('ne connaît l’état que d’une session dont le processus vit', async () => {
    const { id, terminalId } = await startClaude()
    expect(agents.liveState(id)).toBe('starting')
    expect(agents.hasActiveTurn(dir)).toBe(true)
    terminalExited(terminalId, 0)
    expect(agents.liveState(id)).toBeUndefined()
    expect(agents.hasActiveTurn(dir)).toBe(false)
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('sessions refusées par le PTY', () => {
  it('un lancement refusé ne laisse aucune session en base', async () => {
    spawn.mockRejectedValue(new Error('Dossier introuvable'))
    const start = { terminalId: crypto.randomUUID(), cwd: '/supprime', agent: 'claude-code', ...size }
    await expect(call('agents:start', start)).rejects.toThrow('Dossier introuvable')
    expect(await call('agents:list', {})).toEqual([])
  })

  it('une reprise refusée garde le dernier état connu et reste possible', async () => {
    spawn.mockResolvedValueOnce(1)
    const session = (await call('agents:start', {
      terminalId: crypto.randomUUID(),
      cwd: dir,
      agent: 'claude-code',
      ...size,
    })) as { id: string }
    db.prepare("UPDATE agent_sessions SET state = 'done', updated_at = 42 WHERE id = ?").run(session.id)
    // Le processus est fini (sinon la reprise serait refusée comme « déjà ouverte »).
    handlers.clear()
    registerAgentHandlers(db, { spawn, onOutput: () => {}, onExit: () => {}, onUserInput: () => {}, holdInput } as never, {
      notify: { node: '/n', script: '/s' },
      managedSettings: managedSettings(),
      socketPath: '/tmp/x.sock',
      bins: { 'claude-code': 'claude', codex: 'codex' },
    })

    spawn.mockRejectedValueOnce(new Error('Dossier introuvable'))
    const resume = { sessionId: session.id, terminalId: crypto.randomUUID(), ...size }
    await expect(call('agents:resume', resume)).rejects.toThrow('Dossier introuvable')
    expect(await call('agents:list', {})).toMatchObject([{ id: session.id, state: 'done', updatedAt: 42 }])

    spawn.mockResolvedValueOnce(2)
    await expect(
      call('agents:resume', { ...resume, terminalId: crypto.randomUUID() }),
    ).resolves.toMatchObject({
      id: session.id,
    })
  })
})

describe('envoi de commentaires à Codex', () => {
  async function startReadyCodex() {
    spawn.mockResolvedValue(1)
    const terminalId = crypto.randomUUID()
    const { id } = (await call('agents:start', { terminalId, cwd: dir, agent: 'codex', ...size })) as { id: string }
    const finishTurn = () => agents.onSocketEvent({
      agent: 'codex', sessionId: id, ts: Date.now(), event: { type: 'turn-finished' },
    })
    finishTurn()
    return { id, terminalId, finishTurn }
  }

  it('refuse un deuxième lot jusqu’à la notification de fin de tour', async () => {
    const { id, terminalId, finishTurn } = await startReadyCodex()
    const owner = event.sender as never
    let finishWrite!: () => void
    writeConfirmed.mockReturnValueOnce(new Promise<void>((resolve) => { finishWrite = resolve }))
    const transmission = agents.writeReview(id, dir, owner, 'Premier lot')
    await expect(agents.writeReview(id, dir, owner, 'Deuxième lot')).rejects.toThrow(/agent disponible/)
    finishWrite()
    await transmission

    expect(await call('agents:list', {})).toMatchObject([{ id, state: 'working' }])
    expect(event.sender.send).toHaveBeenLastCalledWith('agent:event', {
      sessionId: id, terminalId, state: 'working',
    })
    await expect(agents.writeReview(id, dir, owner, 'Deuxième lot')).rejects.toThrow(/agent disponible/)
    expect(writeConfirmed).toHaveBeenCalledExactlyOnceWith(terminalId, owner, 'Premier lot')

    finishTurn()
    expect(await call('agents:list', {})).toMatchObject([{ id, state: 'done' }])
    expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ id, state: 'done' }))
    await expect(agents.writeReview(id, dir, owner, 'Deuxième lot')).resolves.toBeUndefined()
  })

  it('rétablit la disponibilité après une écriture refusée', async () => {
    const { id, terminalId } = await startReadyCodex()
    const owner = event.sender as never
    const slotAvailable = vi.fn()
    agents.onSlotAvailable(slotAvailable)
    onStateChange.mockClear()
    let rejectWrite!: (error: Error) => void
    writeConfirmed.mockReturnValueOnce(new Promise<void>((_resolve, reject) => { rejectWrite = reject }))
    const transmission = agents.writeReview(id, dir, owner, 'Premier lot')
    const failure = expect(transmission).rejects.toThrow('Écriture PTY refusée')
    const duringWrite = await call('agents:list', {})
    rejectWrite(new Error('Écriture PTY refusée'))
    await failure

    expect(duringWrite).toMatchObject([{ id, state: 'working' }])
    expect(await call('agents:list', {})).toMatchObject([{ id, state: 'done' }])
    expect(event.sender.send).toHaveBeenLastCalledWith('agent:event', { sessionId: id, terminalId, state: 'done' })
    expect(slotAvailable).toHaveBeenCalledOnce()
    expect(onStateChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ state: 'working' }))
    await expect(agents.writeReview(id, dir, owner, 'Premier lot')).resolves.toBeUndefined()
  })
})

it.each(['needs-input', 'turn-finished', 'error', 'expiration'] as const)(
  'oublie l’activité Claude après %s sans la persister ni annoncer un changement d’état',
  async (ending) => {
    vi.useFakeTimers()
    try {
      spawn.mockResolvedValue(1)
      const terminalId = crypto.randomUUID()
      const { id } = await call('agents:start', { terminalId, cwd: dir, agent: 'claude-code', ...size }) as { id: string }
      const hook = { agent: 'claude-code' as const, sessionId: id }
      const activity = () => agents.onSocketEvent({
        ...hook, ts: Date.now(), event: { type: 'activity', activity: 'tests' },
      })

      event.sender.send.mockClear()
      activity()
      expect(event.sender.send).not.toHaveBeenCalled()
      agents.onSocketEvent({ ...hook, ts: Date.now(), event: { type: 'prompt-submitted' } })
      const durable = await call('agents:list', {})
      activity()
      expect(event.sender.send).toHaveBeenLastCalledWith('agent:event', {
        sessionId: id, terminalId, state: 'working', type: 'activity', activity: 'tests',
      })
      expect(await call('agents:list', {})).toEqual(durable)
      expect(onStateChange).toHaveBeenCalledTimes(1)

      if (ending === 'expiration') {
        vi.advanceTimersByTime(599_000)
        activity()
        vi.advanceTimersByTime(599_999)
        expect(event.sender.send).toHaveBeenLastCalledWith('agent:event', expect.objectContaining({ activity: 'tests' }))
        vi.advanceTimersByTime(1)
        expect(event.sender.send).toHaveBeenLastCalledWith('agent:event', {
          sessionId: id, terminalId, state: 'working', type: 'activity', activity: null,
        })
      } else {
        agents.onSocketEvent({ ...hook, ts: Date.now(), event: { type: ending } })
        expect(event.sender.send).toHaveBeenLastCalledWith('agent:event', {
          sessionId: id, terminalId, state: { 'needs-input': 'waiting', 'turn-finished': 'done', error: 'error' }[ending],
        })
        event.sender.send.mockClear()
        activity()
        vi.advanceTimersByTime(600_000)
        expect(event.sender.send).not.toHaveBeenCalled()
      }
    } finally {
      vi.useRealTimers()
    }
  },
)

it('ignore les activités asynchrones plus anciennes et efface le dernier outil quand un nouveau prompt arrive', async () => {
  vi.useFakeTimers()
  try {
    spawn.mockResolvedValue(1)
    const terminalId = crypto.randomUUID()
    const { id } = await call('agents:start', { terminalId, cwd: dir, agent: 'claude-code', ...size }) as { id: string }
    const hook = { agent: 'claude-code' as const, sessionId: id }
    const prompt = () => agents.onSocketEvent({ ...hook, ts: Date.now(), event: { type: 'prompt-submitted' } })
    prompt()
    const old = Date.now()
    vi.advanceTimersByTime(10)
    agents.onSocketEvent({ ...hook, ts: Date.now(), event: { type: 'activity', activity: 'tests' } })
    event.sender.send.mockClear()
    agents.onSocketEvent({ ...hook, ts: old, event: { type: 'activity', activity: 'review' } })
    expect(event.sender.send).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10)
    prompt()
    expect(event.sender.send).toHaveBeenCalledExactlyOnceWith('agent:event', {
      sessionId: id, terminalId, state: 'working', type: 'activity', activity: null,
    })
    event.sender.send.mockClear()
    agents.onSocketEvent({ ...hook, ts: old + 15, event: { type: 'activity', activity: 'review' } })
    expect(event.sender.send).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})


it.each(['code', 'review', 'other'] as const)(
  'expire %s après une minute et ne réactive pas un ancien test',
  async (activity) => {
    vi.useFakeTimers()
    try {
      spawn.mockResolvedValue(1)
      const terminalId = crypto.randomUUID()
      const { id } = await call('agents:start', { terminalId, cwd: dir, agent: 'claude-code', ...size }) as { id: string }
      const hook = { agent: 'claude-code' as const, sessionId: id }
      agents.onSocketEvent({ ...hook, ts: Date.now(), event: { type: 'prompt-submitted' } })
      const oldTest = { ...hook, ts: Date.now(), event: { type: 'activity', activity: 'tests' } as const }
      agents.onSocketEvent(oldTest)
      vi.advanceTimersByTime(100)
      agents.onSocketEvent({ ...hook, ts: Date.now(), event: { type: 'activity', activity } })
      vi.advanceTimersByTime(59_999)
      expect(event.sender.send).toHaveBeenLastCalledWith('agent:event', expect.objectContaining({ activity }))
      vi.advanceTimersByTime(1)
      expect(event.sender.send).toHaveBeenLastCalledWith('agent:event', expect.objectContaining({ activity: null }))
      event.sender.send.mockClear()
      agents.onSocketEvent(oldTest)
      vi.advanceTimersByTime(540_000)
      expect(event.sender.send).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  },
)

it('donne à l’agent le socket CLI de son instance, pas celui d’une instance parente', async ({ onTestFinished }) => {
  vi.stubEnv('WU_CLI_SOCKET', '/run/parent-cli.sock')
  onTestFinished(() => { vi.unstubAllEnvs() })
  handlers.clear()
  registerAgentHandlers(db, { spawn, onOutput: () => {}, onExit: () => {}, onUserInput: () => {}, holdInput } as never, {
    notify: { node: '/n', script: '/s' },
    managedSettings: managedSettings(),
    socketPath: '/tmp/x.sock',
    cliSocketPath: '/tmp/x-cli.sock',
    bins: { 'claude-code': 'claude', codex: 'codex' },
  })
  await call('agents:start', { agent: 'claude-code', cwd: '/repo', terminalId: crypto.randomUUID(), ...size })
  expect(spawn.mock.lastCall?.[0].env.WU_CLI_SOCKET).toBe('/tmp/x-cli.sock')
})

describe('modèle et effort choisis au lancement', () => {
  const choice = { model: 'opus', effort: 'high', size: 'large' } as const

  it('transmet le choix au CLI, le garde en base et l’expose dans la session', async () => {
    spawn.mockResolvedValue(1)
    const session = (await call('agents:start', {
      terminalId: crypto.randomUUID(), cwd: dir, agent: 'claude-code', ...size, ...choice,
    })) as { id: string; model?: string; effort?: string }
    const args = spawn.mock.calls.at(-1)![0].args as string[]
    expect(args).toEqual(expect.arrayContaining(['--model', 'opus', '--effort', 'high']))
    expect(session).toMatchObject({ model: 'opus', effort: 'high' })
    expect(db.prepare('SELECT model, effort, size, retries FROM agent_sessions WHERE id = ?').get(session.id)).toEqual({
      model: 'opus', effort: 'high', size: 'large', retries: 0,
    })
  })

  it('n’ajoute aucun champ à une session sans choix', async () => {
    spawn.mockResolvedValue(1)
    const session = await call('agents:start', {
      terminalId: crypto.randomUUID(), cwd: dir, agent: 'claude-code', ...size,
    })
    expect(session).not.toHaveProperty('model')
    expect(spawn.mock.calls.at(-1)![0].args).not.toContain('--model')
  })

  it.each([{ model: '--dangerously-skip-permissions' }, { model: 'a b' }, { effort: 'ultra' }])(
    'refuse %j',
    async (invalid) => {
      await expect(
        call('agents:start', { terminalId: crypto.randomUUID(), cwd: dir, agent: 'codex', ...size, ...invalid }),
      ).rejects.toThrow()
    },
  )
})

it('refuse de lancer ou de reprendre un agent pendant la restauration de son worktree', async () => {
  const { whileRestoring } = await import('../projects/worktree-busy')
  await whileRestoring(dir, async () => {
    await expect(
      call('agents:start', { terminalId: crypto.randomUUID(), cwd: dir, agent: 'claude-code', ...size }),
    ).rejects.toThrow('restauré')
  })
  expect(spawn).not.toHaveBeenCalled()
})

describe('proposition mémoire de Codex', () => {
  const propose = vi.fn<(value: string) => void>()
  const proposal = 'décision | SQLite\nActiver WAL.'

  async function startCodex(capture?: typeof captureCheckpoint) {
    agents = registerAgentHandlers(
      db,
      { spawn, writeConfirmed, onOutput: (listener) => { emitOutput = listener }, onExit: (listener) => { terminalExited = listener }, onUserInput: () => {}, holdInput, appendNotice },
      {
        notify: { node: '/n', script: '/s' },
        managedSettings: managedSettings(),
        socketPath: '/tmp/x.sock',
        bins: { 'claude-code': 'claude', codex: 'codex' },
        memory: async () => ({ text: '', started: () => {}, propose }),
        captureCheckpoint: capture,
      },
    )
    spawn.mockResolvedValue(1)
    const terminalId = crypto.randomUUID()
    const { id } = (await call('agents:start', { terminalId, cwd: dir, agent: 'codex', prompt: 'Configurer SQLite', ...size })) as { id: string }
    const externalId = crypto.randomUUID()
    const finish = () => agents.onSocketEvent({
      agent: 'codex', sessionId: id, ts: Date.now(), externalId, proposal, event: { type: 'turn-finished' },
    })
    return { id, externalId, finish, exit: () => terminalExited(terminalId, 0) }
  }

  beforeEach(() => propose.mockReset())

  it('isole la fin du PTY précédent après une reprise Codex', async () => {
    const { id, externalId, exit } = await startCodex(captureCheckpoint)
    const oldHookId = spawn.mock.lastCall?.[0].env.WU_SESSION_ID as string
    const server = await startAgentSocket({
      path: join(dir, 'agent.sock'), sessionAgent: agents.sessionAgent, onEvent: agents.onSocketEvent, warn: vi.fn(),
    })
    const notify = async (sessionId: string, fields: Partial<AgentSocketEvent> = {}) => {
      const notice = {
        agent: 'codex', sessionId, ts: Date.now(), externalId, event: { type: 'turn-finished' }, ...fields,
      }
      const client = createConnection(server.path)
      const closed = once(client, 'close')
      client.end(JSON.stringify(notice) + '\n')
      await closed
    }

    vi.useFakeTimers()
    try {
      await notify(oldHookId)
      await notify(oldHookId, { event: { type: 'prompt-submitted' } })
      expect(agents.liveState(id)).toBe('working')
      exit()
      captureCheckpoint.mockClear()
      const terminalId = crypto.randomUUID()
      await expect(call('agents:resume', { sessionId: id, terminalId, ...size })).resolves.toMatchObject({ id })
      const newHookId = spawn.mock.lastCall?.[0].env.WU_SESSION_ID as string

      await notify(oldHookId, { proposal })
      expect(propose).toHaveBeenCalledExactlyOnceWith(proposal)
      expect(agents.liveState(id)).toBe('starting')
      await agents.sendPrompt(id, 'Continuer', ['starting'])
      await notify(oldHookId, { proposal })
      expect(agents.liveState(id)).toBe('working')
      await expect(agents.sendPrompt(id, 'Encore', ['working'])).rejects.toThrow('agent disponible')
      expect(propose).toHaveBeenCalledTimes(1)
      expect(captureCheckpoint).not.toHaveBeenCalled()

      await notify(newHookId)
      expect(agents.liveState(id)).toBe('done')
      expect(captureCheckpoint).toHaveBeenCalledExactlyOnceWith(id)
      expect(agents.promptable(id)).toBe(true)
    } finally {
      vi.useRealTimers()
      await server.close()
    }
  })

  // Codex lance notify en arrière-plan : la fin de tour peut être traitée avant ou après la sortie du PTY.
  it.for([false, true])('rejoint la boîte de réception (sortie du PTY d’abord : %s)', async (exitFirst) => {
    const { finish, exit } = await startCodex()
    if (exitFirst) exit()
    finish()
    if (!exitFirst) exit()
    expect(propose).toHaveBeenCalledExactlyOnceWith(proposal)
  })

  it.for([
    { delay: 2499, delivered: true },
    { delay: 2500, delivered: false },
  ])('traite la proposition du deuxième tour $delay ms après la sortie via le socket', async ({ delay, delivered }) => {
    const { id, externalId, exit } = await startCodex()
    const warn = vi.fn()
    const server = await startAgentSocket({
      path: join(dir, 'agent.sock'), sessionAgent: agents.sessionAgent, onEvent: agents.onSocketEvent, warn,
    })
    const notify = async (fields: Partial<AgentSocketEvent> = {}) => {
      const notice = {
        agent: 'codex', sessionId: id, ts: Date.now(), externalId, proposal, event: { type: 'turn-finished' },
        ...fields,
      }
      const client = createConnection(server.path)
      const closed = once(client, 'close')
      client.end(JSON.stringify(notice) + '\n')
      await closed
    }

    vi.useFakeTimers()
    try {
      await notify({ proposal: undefined })
      expect(db.prepare('SELECT external_id FROM agent_sessions WHERE id = ?').get(id)).toEqual({ external_id: externalId })
      await notify({ event: { type: 'prompt-submitted' }, proposal: undefined })
      expect(agents.liveState(id)).toBe('working')
      exit()
      vi.advanceTimersByTime(delay)

      await notify({ sessionId: crypto.randomUUID() })
      await notify({ agent: 'claude-code' })
      expect(warn).toHaveBeenCalledTimes(2)
      expect(propose).not.toHaveBeenCalled()

      await notify()
      await notify()
      if (delivered) expect(propose).toHaveBeenCalledExactlyOnceWith(proposal)
      else expect(propose).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalledTimes(delivered ? 3 : 4)
    } finally {
      vi.useRealTimers()
      await server.close()
    }
  })
})

describe('prompt initial', () => {
  const task = 'Incident privé\nligne 2 \x1b[201~ confidentielle'
  const pasted = '\x1b[200~Incident privé\nligne 2 [201~ confidentielle\x1b[201~\r'
  const idle = '\x1b]7501;state=idle:app=codex\x1b\\'
  const trust = '\x1b]7501;state=blocked:app=codex:kind=permission:id=startup/trust\x1b\\'
  const argsOf = () => JSON.stringify(spawn.mock.lastCall?.[0].args)
  const hookId = () => spawn.mock.lastCall?.[0].env.WU_SESSION_ID as string
  const sessionReady = () => agents.onSocketEvent({
    agent: 'claude-code', sessionId: hookId(), ts: Date.now(), event: { type: 'session-ready' },
  })
  // Le signal « prêt » propre à chaque agent : hook SessionStart pour Claude Code, OSC « idle » pour Codex.
  const signalReady = (agent: 'claude-code' | 'codex', terminalId: string) =>
    agent === 'claude-code' ? sessionReady() : emitOutput(terminalId, idle)
  const unsentPromptNotices = () =>
    appendNotice.mock.calls.map(([id, message]) => ['terminal:event', { type: 'error', id, message }] as const)
  const storedState = (id: string) =>
    (db.prepare('SELECT state FROM agent_sessions WHERE id = ?').get(id) as { state: string } | undefined)?.state

  async function start(agent: 'claude-code' | 'codex', prompt: string | null = task) {
    spawn.mockResolvedValue(1)
    const terminalId = crypto.randomUUID()
    const { id } = (await call('agents:start', { terminalId, cwd: dir, agent, prompt: prompt ?? undefined, ...size })) as { id: string }
    return { id, terminalId }
  }

  beforeEach(() => {
    vi.mocked(event.sender.send).mockClear()
    appendNotice.mockClear()
  })

  it.each(['claude-code', 'codex'] as const)(
    '%s : le texte multiligne ne passe pas dans les arguments et part en collage une fois l’invite atteignable',
    async (agent) => {
      const { id, terminalId } = await start(agent)
      expect(argsOf()).not.toContain('Incident')
      expect(argsOf()).not.toContain('ligne 2')
      expect(writeConfirmed).not.toHaveBeenCalled()
      expect(agents.liveState(id)).toBe('starting')

      signalReady(agent, terminalId)
      await vi.waitFor(() => expect(writeConfirmed).toHaveBeenCalledOnce())
      expect(writeConfirmed).toHaveBeenCalledWith(terminalId, event.sender, pasted)
      expect(agents.liveState(id)).toBe('working')
    },
  )

  it('Codex : n’envoie rien sur l’écran de confiance, signale l’attente, puis envoie une fois l’écran passé', async () => {
    const { id, terminalId } = await start('codex')
    emitOutput(terminalId, 'Trust this folder? ' + trust.slice(0, 40))
    emitOutput(terminalId, trust.slice(40)) // la séquence arrive coupée en deux morceaux
    expect(agents.liveState(id)).toBe('waiting')
    expect(writeConfirmed).not.toHaveBeenCalled()

    emitOutput(terminalId, idle)
    await vi.waitFor(() => expect(writeConfirmed).toHaveBeenCalledExactlyOnceWith(terminalId, event.sender, pasted))
    expect(agents.liveState(id)).toBe('working')
    emitOutput(terminalId, idle) // un second « idle » n’envoie rien de plus
    expect(writeConfirmed).toHaveBeenCalledOnce()
  })

  it('Claude Code : un écran de confiance lu sur la sortie signale l’attente tout de suite, puis le prompt part au signal', async () => {
    const { id, terminalId } = await start('claude-code')
    emitOutput(terminalId, '\x1b[1mDo you trust the \x1b[0m')
    emitOutput(terminalId, 'files in this folder?\x1b[0m')
    expect(agents.liveState(id)).toBe('waiting')
    expect(writeConfirmed).not.toHaveBeenCalled()

    sessionReady()
    await vi.waitFor(() => expect(writeConfirmed).toHaveBeenCalledOnce())
    expect(agents.liveState(id)).toBe('working')
  })

  describe('hooks de Claude Code désactivés par l’utilisateur', () => {
    const disableHooks = () => writeFileSync(join(claudeConfig, 'settings.json'), JSON.stringify({ disableAllHooks: true }))

    it('signale tout de suite que le prompt ne peut pas partir, avec le texte à copier, sans rien écrire', async () => {
      disableHooks()
      const { id, terminalId } = await start('claude-code')
      expect(agents.liveState(id)).toBe('error')
      expect(writeConfirmed).not.toHaveBeenCalled()
      const shown = unsentPromptNotices()[0]![1]
      expect(shown).toMatchObject({ type: 'error', id: terminalId })
      expect(shown.message).toContain('disableAllHooks')
      expect(shown.message).toContain('Incident privé\r\nligne 2')
      expect(readFileSync(join(claudeConfig, 'settings.json'), 'utf8')).toBe('{"disableAllHooks":true}') // jamais modifiée
    })

    it('laisse partir le prompt quand un réglage local remet les hooks que ceux de l’utilisateur coupent', async () => {
      disableHooks()
      mkdirSync(join(dir, '.claude'))
      writeFileSync(join(dir, '.claude', 'settings.local.json'), JSON.stringify({ disableAllHooks: false }))
      const { id } = await start('claude-code')
      expect(agents.liveState(id)).toBe('starting')
      expect(unsentPromptNotices()).toHaveLength(0)
      sessionReady()
      await vi.waitFor(() => expect(writeConfirmed).toHaveBeenCalledOnce())
    })

    it('suit les réglages de l’administrateur, qui l’emportent', async () => {
      writeFileSync(managedSettings(), JSON.stringify({ disableAllHooks: true }))
      const { id } = await start('claude-code')
      expect(agents.liveState(id)).toBe('error')
    })

    it('ne change rien pour Codex, qui n’a pas besoin de ces hooks pour son signal', async () => {
      disableHooks()
      const { id } = await start('codex')
      expect(agents.liveState(id)).toBe('starting')
      expect(unsentPromptNotices()).toHaveLength(0)
    })
  })

  describe('sans signal', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('Claude Code : signale l’attente après un court délai (écran de confiance), sans rien envoyer, puis envoie au signal', async () => {
      const { id } = await start('claude-code')
      await vi.advanceTimersByTimeAsync(PROMPT_WAIT_NOTICE_MS - 1)
      expect(agents.liveState(id)).toBe('starting')
      await vi.advanceTimersByTimeAsync(1)
      expect(agents.liveState(id)).toBe('waiting')
      expect(writeConfirmed).not.toHaveBeenCalled()

      sessionReady()
      await vi.waitFor(() => expect(writeConfirmed).toHaveBeenCalledOnce())
      expect(agents.liveState(id)).toBe('working')
    })

    it('Claude Code : un démarrage lent sans écran de confiance ne signale ni attente ni notification avant le délai', async () => {
      const { id, terminalId } = await start('claude-code')
      emitOutput(terminalId, 'Claude Code démarre…') // de la sortie sans écran de confiance
      await vi.advanceTimersByTimeAsync(15_000)
      expect(agents.liveState(id)).toBe('starting')
      expect(onStateChange).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(PROMPT_WAIT_NOTICE_MS)
      expect(agents.liveState(id)).toBe('waiting')
    })

    it('passe la session en erreur visible et rend le prompt copiable quand l’invite n’est jamais atteinte', async () => {
      const { id, terminalId } = await start('claude-code')
      await vi.advanceTimersByTimeAsync(PROMPT_READY_TIMEOUT_MS)
      expect(agents.liveState(id)).toBe('error')
      expect(writeConfirmed).not.toHaveBeenCalled()
      expect(agents.isOpen(id)).toBe(true)
      const shown = unsentPromptNotices()[0]![1]
      expect(shown).toMatchObject({ type: 'error', id: terminalId })
      expect(shown.message).toContain('Prompt initial non envoyé')
      expect(shown.message).toContain('Incident privé\r\nligne 2')

      sessionReady() // un signal tardif n’envoie plus rien
      expect(writeConfirmed).not.toHaveBeenCalled()
    })

    it('signale la sortie de Codex avant le signal sans écrire au PTY', async () => {
      const { id, terminalId } = await start('codex')
      terminalExited(terminalId, 0)
      await vi.advanceTimersByTimeAsync(PROMPT_READY_TIMEOUT_MS)
      expect(agents.liveState(id)).toBeUndefined()
      expect(storedState(id)).toBe('error')
      expect(unsentPromptNotices()).toHaveLength(1)
      expect(unsentPromptNotices()[0]![1].message).toContain('Incident privé\r\nligne 2')
      expect(writeConfirmed).not.toHaveBeenCalled()
    })

    it('signale une sortie propre avant le signal et conserve le prompt sans écrire au PTY', async () => {
      const { id, terminalId } = await start('claude-code')
      terminalExited(terminalId, 0)
      expect(agents.liveState(id)).toBeUndefined() // la sortie ferme la session; l’erreur reste signalée dans le terminal
      expect(storedState(id)).toBe('error')
      expect(unsentPromptNotices()[0]![1].message).toContain('Incident privé\r\nligne 2')
      expect(writeConfirmed).not.toHaveBeenCalled()
      sessionReady()
      expect(writeConfirmed).not.toHaveBeenCalled()
    })

    it('garde l’état erreur quand le volet se ferme avant le signal, sans notification système au premier plan', async () => {
      const { id, terminalId } = await start('claude-code')
      terminalExited(terminalId, 0)
      expect(storedState(id)).toBe('error')
      expect(unsentPromptNotices()).toHaveLength(1)
      expect(vi.mocked(event.sender.send).mock.calls.some(([channel]) => channel === 'notification:show')).toBe(false)
      expect(writeConfirmed).not.toHaveBeenCalled()
    })
  })

  it('signale aussi une écriture refusée par le terminal, avec le prompt à copier', async () => {
    writeConfirmed.mockRejectedValueOnce(new Error('terminal fermé'))
    const { id, terminalId } = await start('codex')
    emitOutput(terminalId, idle)
    await vi.waitFor(() => expect(unsentPromptNotices()).toHaveLength(1))
    expect(agents.liveState(id)).toBe('error')
    expect(unsentPromptNotices()[0]![1].message).toContain('terminal fermé')
    expect(unsentPromptNotices()[0]![1].message).toContain('Incident privé')
  })

  it('ne recule pas l’état quand la session a déjà avancé avant le signal, mais rend le prompt copiable', async () => {
    const { id, terminalId } = await start('codex')
    agents.onSocketEvent({ agent: 'codex', sessionId: id, ts: Date.now(), event: { type: 'turn-finished' } })
    emitOutput(terminalId, idle)
    await vi.waitFor(() => expect(unsentPromptNotices()).toHaveLength(1))
    expect(writeConfirmed).not.toHaveBeenCalled()
    expect(agents.liveState(id)).toBe('done') // la session continue : seul le message est affiché
    const message = unsentPromptNotices()[0]![1].message
    expect(message).toContain('Prompt initial non envoyé')
    expect(message).toContain('Incident privé\r\nligne 2')
  })

  it('n’affiche aucune séquence de contrôle du prompt dans le message d’erreur', async () => {
    vi.useFakeTimers()
    try {
      // Les C1 comptent aussi : xterm lit U+009B comme CSI et U+009D comme OSC.
      const hostile = 'Titre\x1b[c\x1b]0;piégé\x07\nLigne 2\ttabulée\x00\x9b31mrouge\x9d0;x\x07'
      const { terminalId } = await start('claude-code', hostile)
      await vi.advanceTimersByTimeAsync(PROMPT_READY_TIMEOUT_MS)
      const { message } = unsentPromptNotices().find(([, payload]) => payload.id === terminalId)![1]
      expect(message).toContain('Titre[c]0;piégé\r\nLigne 2\ttabulée31mrouge0;x')
      const controls = [...message.replace(/\r\n|\t/g, '')].filter((char) => char < ' ' || (char >= '\x7f' && char <= '\x9f'))
      expect(controls).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('envoie aussi le contexte mémoire par le collage, jamais par les arguments', async () => {
    agents = registerAgentHandlers(
      db,
      { spawn, writeConfirmed, onOutput: (listener) => { emitOutput = listener }, onExit: () => {}, onUserInput: () => {}, holdInput, appendNotice },
      {
        notify: { node: '/n', script: '/s' },
        managedSettings: managedSettings(),
        socketPath: '/tmp/x.sock',
        bins: { 'claude-code': 'claude', codex: 'codex' },
        memory: async () => ({ text: 'Note factice : clé du coffre', started: () => {}, propose: () => {} }),
      },
    )
    const { terminalId } = await start('claude-code')
    expect(argsOf()).not.toContain('Note factice')
    expect(argsOf()).not.toContain('Incident')
    sessionReady()
    await vi.waitFor(() => expect(writeConfirmed).toHaveBeenCalledOnce())
    expect(writeConfirmed.mock.lastCall).toEqual([terminalId, event.sender, '\x1b[200~Note factice : clé du coffre\n\n' + pasted.slice('\x1b[200~'.length)])
  })

  it('n’attend aucun signal et ne change pas l’état quand il n’y a pas de prompt', async () => {
    vi.useFakeTimers()
    try {
      const { id } = await start('claude-code', null)
      await vi.advanceTimersByTimeAsync(PROMPT_READY_TIMEOUT_MS)
      expect(agents.liveState(id)).toBe('starting')
      expect(unsentPromptNotices()).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('sessions orphelines après un redémarrage', () => {
  it.each(['starting', 'working', 'waiting'])('passe une session « %s » à « error » au démarrage', (state) => {
    db.prepare(
      "INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('orphan', 'claude-code', ?, ?, 1, 1)",
    ).run(dir, state)
    setupAgents()
    expect(db.prepare("SELECT state FROM agent_sessions WHERE id = 'orphan'").get()).toEqual({ state: 'error' })
  })

  it('laisse les sessions terminées ou en erreur telles quelles', () => {
    const insert = db.prepare(
      "INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'claude-code', ?, ?, 1, 1)",
    )
    insert.run('finished', dir, 'done')
    insert.run('failed', dir, 'error')
    setupAgents()
    expect(db.prepare('SELECT id, updated_at FROM agent_sessions ORDER BY id').all()).toEqual([
      { id: 'failed', updated_at: 1 },
      { id: 'finished', updated_at: 1 },
    ])
  })

  it('traite d’un coup une même base : seules les sessions actives passent à « error »', () => {
    const insert = db.prepare(
      "INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'claude-code', ?, ?, 1, 1)",
    )
    for (const state of ['starting', 'working', 'waiting', 'done']) insert.run(state, dir, state)
    setupAgents()
    expect(db.prepare('SELECT id, state FROM agent_sessions ORDER BY id').all()).toEqual([
      { id: 'done', state: 'done' },
      { id: 'starting', state: 'error' },
      { id: 'waiting', state: 'error' },
      { id: 'working', state: 'error' },
    ])
  })
})

describe('hooks désactivés par projet', () => {
  const disabledHooks = vi.fn<(cwd: string) => Promise<AgentHookId[]>>()
  beforeEach(() => {
    spawn.mockResolvedValue(1)
    agents = registerAgentHandlers(
      db,
      { spawn, writeConfirmed, onOutput: () => {}, onExit: () => {}, onUserInput: () => {}, holdInput, appendNotice },
      {
        notify: { node: '/n', script: '/s' }, socketPath: '/tmp/x.sock', managedSettings: managedSettings(),
        bins: { 'claude-code': 'claude', codex: 'codex' }, disabledHooks,
      },
    )
  })
  const start = (agent: 'claude-code' | 'codex', prompt?: string) =>
    call('agents:start', { terminalId: crypto.randomUUID(), cwd: dir, agent, ...(prompt && { prompt }), ...size })
  const args = () => spawn.mock.lastCall![0].args as string[]

  it('retire du lancement les hooks désactivés pour le dossier', async () => {
    disabledHooks.mockResolvedValue(['Stop', 'notify'])
    await start('claude-code')
    expect(disabledHooks).toHaveBeenLastCalledWith(dir)
    expect(args()[args().indexOf('--settings') + 1]).not.toContain('turn-finished')
    await start('codex')
    expect(args()).toEqual([])
  })

  it('signale tout de suite qu’un prompt ne partira pas sans SessionStart', async () => {
    disabledHooks.mockResolvedValue(['SessionStart'])
    await start('claude-code', 'Corriger le bug')
    expect(appendNotice).toHaveBeenLastCalledWith(expect.any(String), expect.stringContaining('SessionStart'))
    expect(writeConfirmed).not.toHaveBeenCalled()
  })

  it('suit les tours après un collage manuel quand seul SessionStart est désactivé', async () => {
    disabledHooks.mockResolvedValue(['SessionStart'])
    const session = (await start('claude-code', 'Corriger le bug')) as { id: string; state: string }
    expect(session.state).toBe('starting')
    const hook = { agent: 'claude-code' as const, sessionId: session.id, ts: Date.now() }
    agents.onSocketEvent({ ...hook, event: { type: 'prompt-submitted' } })
    expect(db.prepare('SELECT state FROM agent_sessions WHERE id = ?').get(session.id)).toEqual({ state: 'working' })
    agents.onSocketEvent({ ...hook, event: { type: 'turn-finished' } })
    expect(db.prepare('SELECT state FROM agent_sessions WHERE id = ?').get(session.id)).toEqual({ state: 'done' })
  })
})

describe('compte choisi au lancement', () => {
  const account = '3b241101-e2bb-4255-8caf-4136c566a962'
  const accountEnv = vi.fn((agent: string, id: string) => ({ [agent === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR']: join(dir, id) }))
  const credits = { reportClaude: vi.fn(), claudeStatusLineIsUsers: vi.fn() }
  let exited: (terminalId: string, code: number) => void
  beforeEach(() => {
    spawn.mockResolvedValue(1)
    accountEnv.mockClear()
    agents = registerAgentHandlers(
      db,
      { spawn, writeConfirmed, onOutput: () => {}, onExit: (listener) => { exited = listener }, onUserInput: () => {}, holdInput, appendNotice },
      {
        notify: { node: '/n', script: '/s' }, socketPath: '/tmp/x.sock', managedSettings: managedSettings(),
        bins: { 'claude-code': 'claude', codex: 'codex' }, accountEnv, credits,
      },
    )
  })
  const env = () => spawn.mock.lastCall![0].env as Record<string, string>

  it('lance le CLI avec le dossier du compte, le garde en base et le reprend avec le même compte', async () => {
    const terminalId = crypto.randomUUID()
    const session = await call('agents:start', { terminalId, cwd: dir, agent: 'claude-code', account, ...size })
    expect(session).toMatchObject({ account })
    expect(accountEnv).toHaveBeenLastCalledWith('claude-code', account)
    expect(env()['CLAUDE_CONFIG_DIR']).toBe(join(dir, account))
    expect(agents.usesAccount(account)).toBe(true)
    exited(terminalId, 0)
    expect(agents.usesAccount(account)).toBe(false)
    await call('agents:resume', { sessionId: (session as { id: string }).id, terminalId: crypto.randomUUID(), ...size })
    expect(env()['CLAUDE_CONFIG_DIR']).toBe(join(dir, account))
  })

  it('lit la barre d’état de l’utilisateur dans le dossier du compte', async () => {
    writeFileSync(join(claudeConfig, 'settings.json'), '{"statusLine":{}}')
    await call('agents:start', { terminalId: crypto.randomUUID(), cwd: dir, agent: 'claude-code', account, ...size })
    expect(credits.claudeStatusLineIsUsers).not.toHaveBeenCalled()
    expect(JSON.stringify(spawn.mock.lastCall![0].args)).toContain('rate-limits')
  })

  it('garde le compte par défaut du CLI sans choix', async () => {
    const session = await call('agents:start', { terminalId: crypto.randomUUID(), cwd: dir, agent: 'codex', ...size })
    expect(session).not.toHaveProperty('account')
    expect(accountEnv).not.toHaveBeenCalled()
    expect(env()['CODEX_HOME']).toBe(join(dir, 'codex-home'))
  })

  it('n’enregistre aucune session quand le compte est refusé', async () => {
    accountEnv.mockImplementationOnce(() => { throw new Error('Compte inconnu') })
    await expect(call('agents:start', { terminalId: crypto.randomUUID(), cwd: dir, agent: 'codex', account, ...size }))
      .rejects.toThrow('Compte inconnu')
    expect(spawn).not.toHaveBeenCalled()
    expect(db.prepare('SELECT count(*) AS n FROM agent_sessions').get()).toEqual({ n: 0 })
  })
})

describe('compte retiré pendant la préparation d’une reprise', () => {
  const account = '3b241101-e2bb-4255-8caf-4136c566a962'
  let declared = true
  let releaseHooks: (hooks: AgentHookId[]) => void = () => {}
  let exited: (terminalId: string, code: number) => void
  const accountEnv = vi.fn((_agent: string, id: string) => {
    if (!declared) throw new Error('Compte inconnu ou supprimé.')
    return { CLAUDE_CONFIG_DIR: join(dir, id) }
  })
  const disabledHooks = vi.fn<(cwd: string) => Promise<AgentHookId[]>>()
  // Suppression telle que la fait le gestionnaire des comptes : refusée si une session l'utilise.
  const removeAccount = () => {
    if (agents.usesAccount(account)) return false
    declared = false
    return true
  }
  beforeEach(() => {
    declared = true
    spawn.mockResolvedValue(1)
    disabledHooks.mockResolvedValue([])
    agents = registerAgentHandlers(
      db,
      { spawn, writeConfirmed, onOutput: () => {}, onExit: (listener) => { exited = listener }, onUserInput: () => {}, holdInput, appendNotice },
      {
        notify: { node: '/n', script: '/s' }, socketPath: '/tmp/x.sock', managedSettings: managedSettings(),
        bins: { 'claude-code': 'claude', codex: 'codex' }, accountEnv, disabledHooks,
      },
    )
  })

  it('ne laisse pas réussir à la fois la reprise et la suppression du compte', async () => {
    const terminalId = crypto.randomUUID()
    const session = await call('agents:start', { terminalId, cwd: dir, agent: 'claude-code', account, ...size }) as { id: string }
    exited(terminalId, 0)
    spawn.mockClear()
    disabledHooks.mockImplementationOnce(() => new Promise((resolve) => { releaseHooks = resolve }))
    const resumed = call('agents:resume', { sessionId: session.id, terminalId: crypto.randomUUID(), ...size })
    await vi.waitFor(() => expect(disabledHooks).toHaveBeenCalledTimes(2))
    const removed = removeAccount()
    releaseHooks([])
    const outcome = await resumed.then(() => true, () => false)
    expect(removed && outcome).toBe(false)
    expect(spawn).not.toHaveBeenCalled()
  })
})

describe('reprises d’un compte supprimé', () => {
  const kept = '3b241101-e2bb-4255-8caf-4136c566a962'
  const removed = '9f0c2a4e-1d3b-4c5a-8e7f-6a5b4c3d2e1f'
  const accounts = { 'claude-code': [{ id: kept, name: 'Pro' }], codex: [] }
  const insert = (id: string, at: number, account: string | null) =>
    db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at, account) VALUES (?, 'claude-code', ?, 'done', ?, ?, ?)")
      .run(id, dir, at, at, account)
  beforeEach(() => {
    agents = registerAgentHandlers(
      db,
      { spawn, writeConfirmed, onOutput: () => {}, onExit: () => {}, onUserInput: () => {}, holdInput, appendNotice },
      {
        notify: { node: '/n', script: '/s' }, socketPath: '/tmp/x.sock', managedSettings: managedSettings(),
        bins: { 'claude-code': 'claude', codex: 'codex' }, accounts: () => accounts,
      },
    )
  })

  it('retire ses sessions avant la limite et garde le compte par défaut et les comptes déclarés', async () => {
    insert('défaut', 0, null)
    insert('déclaré', 1, kept)
    for (let at = 2; at < 202; at++) insert(`supprimé-${at}`, at, removed)
    const ids = ((await call('agents:resumable', {})) as { id: string }[]).map(({ id }) => id)
    expect(ids).toEqual(['déclaré', 'défaut'])
    await expect(call('agents:resumable', { sessionId: 'supprimé-2' })).resolves.toEqual([])
  })

  it('ne garde pas un compte déclaré pour un autre agent', async () => {
    db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at, external_id, account) VALUES ('codex', 'codex', ?, 'done', 0, 0, 't', ?)")
      .run(dir, kept)
    await expect(call('agents:resumable', { sessionId: 'codex' })).resolves.toEqual([])
  })

  it('refuse une reprise directe avec une erreur explicite', async () => {
    const sessionId = crypto.randomUUID()
    insert(sessionId, 0, removed)
    await expect(call('agents:resume', { sessionId, terminalId: crypto.randomUUID(), ...size }))
      .rejects.toThrow('Le compte de cette session a été supprimé')
    expect(spawn).not.toHaveBeenCalled()
  })
})

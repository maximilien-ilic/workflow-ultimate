import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentHookEventSchema, agentSocketPath, startAgentSocket, type AgentSocket } from './socket'

const exec = promisify(execFile)
const notify = resolve('resources/wu-notify')

it('réserve la sortie du PTY au terminal et la refuse dans les événements de hook', () => {
  expect(agentHookEventSchema.safeParse({ type: 'pty-exit', code: 0 }).success).toBe(false)
})

describe('agent events socket', () => {
  let directory: string
  let path: string
  let server: AgentSocket | undefined
  const sessionId = randomUUID()
  const onEvent = vi.fn()
  const warn = vi.fn()
  const start = () =>
    startAgentSocket({
      path,
      sessionAgent: (id) => (id === sessionId ? 'claude-code' : undefined),
      onEvent,
      warn,
    })
  const line = JSON.stringify({ sessionId, agent: 'claude-code', event: { type: 'needs-input' }, ts: 25 })
  const hookEnv = () => ({ ...process.env, WU_SESSION_ID: sessionId, WU_AGENT_SOCKET: path })

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'wu-agent-socket-'))
    path = join(directory, 'agent.sock')
    server = undefined
    onEvent.mockClear()
    warn.mockClear()
  })

  afterEach(async () => {
    await server?.close()
    rmSync(directory, { recursive: true, force: true })
  })

  it('utilise XDG_RUNTIME_DIR s’il existe, sinon le dossier d’état', async () => {
    const runtime = join(directory, 'run')
    const state = join(directory, 'state')
    const env = { XDG_RUNTIME_DIR: runtime, XDG_STATE_HOME: state }
    expect(await agentSocketPath({ env, home: directory })).toBe(join(state, 'workflow-ultimate/agent.sock'))
    mkdirSync(runtime, { mode: 0o700 })
    expect(await agentSocketPath({ env, home: directory })).toBe(join(runtime, 'workflow-ultimate.sock'))
    expect(await agentSocketPath({ env: {}, home: directory })).toBe(
      join(directory, '.local/state/workflow-ultimate/agent.sock'),
    )
  })

  it('cadre les lignes fragmentées et continue après une ligne trop longue, invalide ou inconnue', async () => {
    server = await start()
    expect(statSync(path).mode & 0o777).toBe(0o600)
    const client = createConnection(path)
    try {
      await once(client, 'connect')
      client.write(line.slice(0, 40))
      client.write(line.slice(40) + '\n')
      client.write('x'.repeat(64 * 1024))
      client.write('x\n\n')
      client.write(
        JSON.stringify({ sessionId: randomUUID(), agent: 'codex', event: { type: 'error' }, ts: 25 }) + '\n',
      )
      client.write(line.replace('claude-code', 'codex') + '\n')
      client.write(line.replace('needs-input', 'bad') + '\n')
      client.write(line + '\n')
      await vi.waitFor(() => expect(onEvent).toHaveBeenCalledTimes(2))
      expect(onEvent.mock.calls).toEqual([[JSON.parse(line)], [JSON.parse(line)]])
      expect(warn).toHaveBeenCalledTimes(5)
    } finally {
      client.destroy()
    }
  })

  it.each(['claude-code', 'codex'] as const)('transmet uniquement le bloc explicite de fin de tour pour %s', async agent => {
    server = await startAgentSocket({ path, sessionAgent: () => agent, onEvent })
    const proposal = 'commande | Tests\nLancer `npm test`.'
    const message = 'Privé avant le bloc\n```wu-memory\n' + proposal + '\n```'
    const args = [agent, 'turn-finished']
    if (agent === 'codex') args.push(JSON.stringify({ type: 'agent-turn-complete', 'last-assistant-message': message }))
    const child = spawn(notify, args, {env: {...hookEnv(), WU_MEMORY_PROPOSALS:'1'},stdio:'pipe'})
    child.stdin.end(JSON.stringify({hook_event_name:'Stop',last_assistant_message:message}))
    expect(await once(child,'close')).toEqual([0,null])
    await vi.waitFor(()=>expect(onEvent).toHaveBeenCalledExactlyOnceWith({
      sessionId,agent,event:{type:'turn-finished'},ts:expect.any(Number),proposal,
    }))
  })

  async function notifyTool(tool_name: string, tool_input: unknown, agent = 'claude-code') {
    const child = spawn(notify, [agent, 'activity'], { env: hookEnv(), stdio: 'pipe' })
    let output = ''
    child.stdout.on('data', (data: Buffer) => { output += data.toString() })
    child.stderr.on('data', (data: Buffer) => { output += data.toString() })
    child.stdin.on('error', () => {}) // Codex ignore cet événement et peut fermer le pipe.
    child.stdin.end(JSON.stringify({
      hook_event_name: 'PreToolUse', tool_name, tool_input,
      cwd: '/privé', transcript_path: '/transcription',
    }))
    expect(await once(child, 'close')).toEqual([0, null])
    expect(output).toBe('')
  }

  it.each([
    ['Bash', { command: 'npm test' }, 'tests'],
    ['Bash', { command: 'npm test -- src/x' }, 'tests'],
    ['Bash', { command: 'npx vitest run src/x.test.ts --maxWorkers=1' }, 'tests'],
    ['Bash', { command: 'npx playwright test tests/e2e/y' }, 'tests'],
    ['Bash', { command: 'npm testament' }, 'other'],
    ['Bash', { command: 'npm test; touch /tmp/x' }, 'other'],
    ['Bash', { command: 'npm test | cat' }, 'other'],
    ['Bash', { command: 'npm test < /tmp/x' }, 'other'],
    ['Bash', { command: 'npm test\n' }, 'other'],
    ['Bash', { command: 'npm test $(whoami)' }, 'other'],
    ['Bash', { command: 'npm test `whoami`' }, 'other'],
    ['Bash', { command: 'npm run test:e2e' }, 'tests'],
    ['Bash', { command: '  go test ./...  ' }, 'tests'],
    ['Bash', { command: 'npm test && touch /privé' }, 'other'],
    ['Bash', { command: 'npm run test:custom' }, 'other'],
    ['Bash', { command: 'npm test > /privé' }, 'other'],
    ['Bash', { command: 'echo "npm test"' }, 'other'],
    ['Grep', { pattern: 'contenu privé' }, 'review'],
    ['Glob', { pattern: '/privé' }, 'review'],
    ['Read', { file_path: '/privé' }, 'review'],
    ['Edit', { file_path: '/privé', new_string: 'contenu privé' }, 'code'],
    ['Write', { file_path: '/privé', content: 'contenu privé' }, 'code'],
    ['WebFetch', { prompt: 'contenu privé' }, 'other'],
  ])('classe %s avec %j en %s et transmet uniquement la catégorie', async (name, input, activity) => {
    server = await start()
    await notifyTool(name, input)
    await vi.waitFor(() => expect(onEvent).toHaveBeenCalledExactlyOnceWith({
      sessionId, agent: 'claude-code', ts: expect.any(Number), event: { type: 'activity', activity },
    }))
    expect(warn).not.toHaveBeenCalled()
  })

  async function notifyRateLimits(input: string) {
    const child = spawn(notify, ['claude-code', 'rate-limits'], { env: hookEnv(), stdio: 'pipe' })
    let output = ''
    child.stdout.on('data', (data: Buffer) => { output += data.toString() })
    child.stdin.end(input)
    expect(await once(child, 'close')).toEqual([0, null])
    expect(output).toBe('') // la barre d'état de l'appli reste vide
  }

  it('transmet seulement pourcentages et heures de la barre d’état', async () => {
    server = await start()
    await notifyRateLimits(JSON.stringify({
      cwd: '/privé', session_id: 'secret',
      rate_limits: { five_hour: { used_percentage: 42, resets_at: 1_800_000_000 }, seven_day: { used_percentage: 7 } },
    }))
    await vi.waitFor(() => expect(onEvent).toHaveBeenCalledExactlyOnceWith({
      sessionId, agent: 'claude-code', ts: expect.any(Number),
      event: { type: 'rate-limits', windows: [
        { usedPercent: 42, resetsAt: 1_800_000_000_000, windowMinutes: 300 },
        { usedPercent: 7, resetsAt: null, windowMinutes: 10_080 },
      ] },
    }))
  })

  it('transmet le signal de session prête de Claude Code, mais pas celui de Codex', async () => {
    server = await start()
    const sessionReady = (agent: string) => exec(notify, [agent, 'session-ready'], { env: hookEnv() })
    await sessionReady('codex')
    expect(onEvent).not.toHaveBeenCalled()
    await sessionReady('claude-code')
    await vi.waitFor(() => expect(onEvent).toHaveBeenCalledExactlyOnceWith({
      sessionId, agent: 'claude-code', ts: expect.any(Number), event: { type: 'session-ready' },
    }))
    expect(warn).not.toHaveBeenCalled()
  })

  it('ignore une barre d’état sans limites ou illisible', async () => {
    server = await start()
    await notifyRateLimits(JSON.stringify({ model: 'x' }))
    await notifyRateLimits('pas du json')
    expect(onEvent).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('reste silencieux si le socket manque ou si Codex invoque le hook d’outil', async () => {
    await notifyTool('Read', { file_path: '/privé' })
    server = await start()
    await notifyTool('Read', { file_path: '/privé' }, 'codex')
    expect(onEvent).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('ne remplace jamais un socket en écoute', async () => {
    server = await start()
    const live = statSync(path)
    await expect(start()).rejects.toThrow(/utilisé/)
    expect(statSync(path).ino).toBe(live.ino)
    await exec(notify, ['claude-code', 'turn-finished'], { env: hookEnv(), timeout: 2500 })
    await vi.waitFor(() => expect(onEvent).toHaveBeenCalledOnce())
  })

  it('ne supprime jamais un fichier ordinaire', async () => {
    writeFileSync(path, 'keep')
    await expect(start()).rejects.toThrow(/socket/)
    expect(statSync(path).isFile()).toBe(true)
  })

  it('réoccupe le socket laissé par un processus arrêté', async () => {
    const child = spawn(
      process.execPath,
      ['-e', 'require("node:net").createServer().listen(process.argv[1], () => console.log("ready"))', path],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    try {
      await once(child.stdout, 'data')
    } finally {
      const stopped = once(child, 'exit')
      child.kill('SIGKILL')
      await stopped
    }
    expect(statSync(path).isSocket()).toBe(true)
    server = await start()
    const result = await exec(notify, ['claude-code', 'needs-input'], { env: hookEnv(), timeout: 2500 })
    expect(result).toEqual({ stdout: '', stderr: '' })
    await vi.waitFor(() =>
      expect(onEvent).toHaveBeenCalledWith({
        sessionId,
        agent: 'claude-code',
        event: { type: 'needs-input' },
        ts: expect.any(Number),
      }),
    )
  })

  it('le hook reste silencieux et réussit quand le socket est absent', async () => {
    await expect(
      exec(notify, ['claude-code', 'needs-input'], { env: hookEnv(), timeout: 2200 }),
    ).resolves.toEqual({
      stdout: '',
      stderr: '',
    })
  })

  it('livre l’événement même si le main reste occupé plus longtemps que le délai du hook', async () => {
    const mainBusyMs = 2500 // Plus que le setTimeout de 1800 ms de resources/wu-notify.
    let received = ''
    let finish = () => {}
    const done = new Promise<void>((resolve) => { finish = resolve })
    const busyServer = createServer((client) => {
      // Le blocage démarre quand le hook s'est connecté : plus de course avec son envoi.
      for (const end = Date.now() + mainBusyMs; Date.now() < end; ) continue
      client.on('data', (chunk) => (received += chunk))
      client.on('end', () => finish())
    })
    await new Promise<void>((resolve) => busyServer.listen(path, resolve))
    try {
      spawn(notify, ['claude-code', 'needs-input'], { env: hookEnv(), stdio: 'ignore' })
      await done
      expect(JSON.parse(received)).toMatchObject({ sessionId, event: { type: 'needs-input' } })
    } finally {
      busyServer.close()
    }
  })

  it('extrait uniquement thread-id du JSON ajouté par Codex', async () => {
    server = await startAgentSocket({
      path,
      sessionAgent: (id) => (id === sessionId ? 'codex' : undefined),
      onEvent,
      warn,
    })
    const externalId = '019a0000-0000-7000-8000-000000000001'
    const payload = {
      type: 'agent-turn-complete',
      'thread-id': externalId,
      'input-messages': ['secret-test'],
    }
    await exec(notify, ['codex', 'turn-finished', JSON.stringify(payload)], { env: hookEnv(), timeout: 2200 })
    await vi.waitFor(() =>
      expect(onEvent).toHaveBeenCalledExactlyOnceWith({
        sessionId,
        agent: 'codex',
        event: { type: 'turn-finished' },
        externalId,
        ts: expect.any(Number),
      }),
    )

    await exec(
      notify,
      ['codex', 'turn-finished', JSON.stringify({ ...payload, 'thread-id': 'not-a-uuid' })],
      {
        env: hookEnv(),
        timeout: 2200,
      },
    )
    await vi.waitFor(() =>
      expect(onEvent).toHaveBeenNthCalledWith(2, {
        sessionId,
        agent: 'codex',
        event: { type: 'turn-finished' },
        ts: expect.any(Number),
      }),
    )
  })
})

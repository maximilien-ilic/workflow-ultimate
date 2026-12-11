import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLI_HELP, parseCli, runCli } from './cli'
import { CliNotFoundError, startCliSocket } from './cli-server'

const packaged = (...args: string[]) => parseCli(['/opt/wu/workflow-ultimate', ...args], {}, false)

describe('parseCli', () => {
  it.each([
    [['projects', 'list'], { command: 'projects.list' }],
    [['terminals', 'list'], { command: 'terminals.list' }],
    [['worktrees', 'list'], { command: 'worktrees.list' }],
    [['worktrees', 'find', 'https://github.com/o/r/pull/1'], { command: 'worktrees.find', url: 'https://github.com/o/r/pull/1' }],
    [['worktrees', 'list', '--project', 'p1'], { command: 'worktrees.list', projectId: 'p1' }],
    [['tasks', 'list', '--project=p1'], { command: 'tasks.list', projectId: 'p1' }],
    [['--enable-logging', 'tasks', 'list'], { command: 'tasks.list' }],
    [['terminals', 'read', 't1'], { command: 'terminals.read', terminalId: 't1', lines: 100 }],
    [['terminals', 'read', 't1', '--lines', '5'], { command: 'terminals.read', terminalId: 't1', lines: 5 }],
    [['terminals', 'wait', 't1', '--for', 'idle', '--timeout=30'], { command: 'terminals.wait', terminalId: 't1', until: 'idle', timeoutSeconds: 30 }],
    [['sessions', 'list'], { command: 'sessions.list' }],
    [['sessions', 'send', 's1', 'relis la PR'], { command: 'sessions.send', sessionId: 's1', message: 'relis la PR' }],
    [['sessions', 'send', 's1', 'help'], { command: 'sessions.send', sessionId: 's1', message: 'help' }],
    [['sessions', 'send', 's1', '--', '--help'], { command: 'sessions.send', sessionId: 's1', message: '--help' }],
    [['sessions', 'send', 's1', 'suite', '--wait', '--timeout', '30'], { command: 'sessions.send', sessionId: 's1', message: 'suite', timeoutSeconds: 30 }],
  ])('lit la commande %j', (args, request) => {
    expect(packaged(...args)).toEqual({ request })
  })

  it('lit la session de l’agent courant dans WU_SESSION_ID', () => {
    const argv = ['/opt/wu/workflow-ultimate', 'context']
    expect(parseCli(argv, { WU_SESSION_ID: 's1' }, false)).toEqual({ request: { command: 'context', sessionId: 's1' } })
    expect(parseCli(argv, {}, false)).toEqual({ error: expect.stringContaining('WU_SESSION_ID') })
  })

  it('joint la session appelante à sessions send, pour refuser l’envoi à soi-même', () => {
    const argv = ['/opt/wu/workflow-ultimate', 'sessions', 'send', 's1', 'x']
    expect(parseCli(argv, { WU_SESSION_ID: 'h1' }, false))
      .toEqual({ request: { command: 'sessions.send', sessionId: 's1', message: 'x', callerSessionId: 'h1' } })
  })

  it.each([
    [['browser', 'tabs'], { command: 'browser.tabs', sessionId: 's1' }],
    [['browser', 'open', 'http://localhost:3000/'], { command: 'browser.open', sessionId: 's1', url: 'http://localhost:3000/' }],
    [['browser', 'open', 'http://localhost:3000/', '--tab', 'b1'], { command: 'browser.open', sessionId: 's1', url: 'http://localhost:3000/', tabId: 'b1' }],
    [['browser', 'snapshot', 'b1'], { command: 'browser.snapshot', sessionId: 's1', tabId: 'b1' }],
    [['browser', 'text', 'b1'], { command: 'browser.text', sessionId: 's1', tabId: 'b1' }],
    [['browser', 'screenshot', 'b1'], { command: 'browser.screenshot', sessionId: 's1', tabId: 'b1' }],
    [['browser', 'click', 'b1', '42'], { command: 'browser.click', sessionId: 's1', tabId: 'b1', ref: 42 }],
    [['browser', 'type', 'b1', '42', '-h --texte'], { command: 'browser.type', sessionId: 's1', tabId: 'b1', ref: 42, text: '-h --texte' }],
    [['browser', 'eval', 'b1', 'document.title'], { command: 'browser.eval', sessionId: 's1', tabId: 'b1', script: 'document.title' }],
  ])('lit la commande du navigateur %j avec la session de l’agent', (args, request) => {
    expect(parseCli(['/opt/wu/workflow-ultimate', ...args], { WU_SESSION_ID: 's1' }, false)).toEqual({ request })
  })

  it.each([
    [['worktrees', 'find']],
    [['worktrees', 'find', 'a', 'b']],
    [['browser']],
    [['browser', 'tabs', 'extra']],
    [['browser', 'open']],
    [['browser', 'open', 'http://localhost/', '--other']],
    [['browser', 'snapshot']],
    [['browser', 'click', 'b1']],
    [['browser', 'click', 'b1', 'x']],
    [['browser', 'type', 'b1', '42']],
    [['browser', 'eval', 'b1', '']],
    [['browser', 'eval', 'b1', 'x'.repeat(10_001)]],
    [['browser', 'close', 'b1']],
  ])('refuse un usage invalide du navigateur (%j)', (args) => {
    expect(parseCli(['/opt/wu/workflow-ultimate', ...args], { WU_SESSION_ID: 's1' }, false)).toEqual({ error: expect.any(String) })
  })

  it.each([
    [['runs', 'show'], { command: 'runs.show', sessionId: 's1' }],
    [['runs', 'ask', 'human', 'On fusionne ?', '--timeout', '60'], { command: 'runs.ask', sessionId: 's1', to: 'human', question: 'On fusionne ?', timeoutSeconds: 60 }],
    [['runs', 'ask', '2', '--timeout=5', '--', '-h'], { command: 'runs.ask', sessionId: 's1', to: 2, question: '-h', timeoutSeconds: 5 }],
    [['runs', 'reply', '7', 'help'], { command: 'runs.reply', sessionId: 's1', messageId: 7, answer: 'help' }],
  ])('lit la commande de run %j avec la session de l’agent', (args, request) => {
    expect(parseCli(['/opt/wu/workflow-ultimate', ...args], { WU_SESSION_ID: 's1' }, false)).toEqual({ request })
  })

  it.each([
    [['runs']],
    [['runs', 'show', 'extra']],
    [['runs', 'ask', 'human', 'Q ?']],
    [['runs', 'ask', 'human', 'Q ?', '--timeout', '601']],
    [['runs', 'ask', 'toi', 'Q ?', '--timeout', '5']],
    [['runs', 'ask', '0', 'Q ?', '--timeout', '5']],
    [['runs', 'ask', 'human', ' ', '--timeout', '5']],
    [['runs', 'ask', 'human', 'x'.repeat(4_001), '--timeout', '5']],
    [['runs', 'reply', '7']],
    [['runs', 'reply', 'x', 'R']],
    [['runs', 'reply', '7', 'R', '--timeout', '5']],
    [['runs', 'reply', '7', 'deux', 'mots']],
  ])('refuse un usage invalide des runs (%j)', (args) => {
    expect(parseCli(['/opt/wu/workflow-ultimate', ...args], { WU_SESSION_ID: 's1' }, false)).toEqual({ error: expect.any(String) })
  })

  it.each([
    [['gate', 'Quelle base ?', 'SQLite', 'Postgres'], { question: 'Quelle base ?', options: ['SQLite', 'Postgres'] }],
    [['gate', '--', '-q', 'help', '-b'], { question: '-q', options: ['help', '-b'] }],
  ])('lit l’ouverture de porte %j avec la session de l’agent', (args, opened) => {
    expect(parseCli(['/opt/wu/workflow-ultimate', ...args], { WU_SESSION_ID: 's1' }, false))
      .toEqual({ request: { command: 'gate.open', sessionId: 's1', ...opened } })
  })

  it.each([
    [['gate']],
    [['gate', 'Q ?', 'seule']],
    [['gate', ' ', 'A', 'B']],
    [['gate', 'Q ?', 'A', ' ']],
    [['gate', 'Q ?', 'A', 'x'.repeat(201)]],
    [['gate', 'Q ?', '1', '2', '3', '4', '5', '6', '7']],
    [['gate', 'Q ?', 'A', 'B', '--option', 'C']],
  ])('refuse un usage invalide de gate (%j)', (args) => {
    expect(parseCli(['/opt/wu/workflow-ultimate', ...args], { WU_SESSION_ID: 's1' }, false)).toEqual({ error: expect.any(String) })
  })

  it('exige WU_SESSION_ID pour gate, et garde l’aide', () => {
    expect(packaged('gate', 'Q ?', 'A', 'B')).toEqual({ error: expect.stringContaining('WU_SESSION_ID') })
    expect(packaged('gate', '--help')).toEqual({ help: true })
  })

  it('exige WU_SESSION_ID pour les runs, et garde l’aide', () => {
    expect(packaged('runs', 'show')).toEqual({ error: expect.stringContaining('WU_SESSION_ID') })
    expect(packaged('runs', '--help')).toEqual({ help: true })
  })

  it('exige WU_SESSION_ID pour le navigateur, et garde l’aide', () => {
    expect(packaged('browser', 'tabs')).toEqual({ error: expect.stringContaining('WU_SESSION_ID') })
    expect(packaged('browser', '--help')).toEqual({ help: true })
  })

  it('saute le script de l’appli en développement', () => {
    const argv = ['/usr/bin/electron', '--inspect=0', 'out/main/index.js', '--user-data-dir=/p', 'projects', 'list']
    expect(parseCli(argv, {}, true)).toEqual({ request: { command: 'projects.list' } })
    expect(parseCli(['/usr/bin/electron', 'out/main/index.js'], {}, true)).toBeNull()
  })

  it.each([[['--help']], [['-h']], [['help']], [['tasks', '--help']], [['sessions', '--help']], [['sessions', 'send', '-h']]])('affiche l’aide (%j)', (args) => {
    expect(packaged(...args)).toEqual({ help: true })
  })

  it.each([
    [[]], [['--action', 'window.show']], [['--action=projects']], [['/home/u/fichier']], [['--no-sandbox']],
    [['file:///home/u/f']], [['https://example.com']], [['/home/u/projet', '--no-sandbox']], [['/a', '/b']], [['.']],
  ])(
    'laisse démarrer l’appli sans commande (%j)',
    (args) => expect(packaged(...args)).toBeNull(),
  )

  it('refuse une commande inconnue comme un usage invalide', () => {
    expect(packaged('projets', 'list')).toEqual({ error: expect.stringContaining('Commande inconnue') })
  })

  it.each([
    [['projects']],
    [['projects', 'remove']],
    [['tasks', 'list', '--project']],
    [['tasks', 'list', '--other']],
    [['projects', 'list', 'extra']],
    [['context', '--project', 'p1']],
    [['terminals', 'read']],
    [['terminals', 'read', 't1', 't2']],
    [['terminals', 'read', 't1', '--lines', '0']],
    [['terminals', 'read', 't1', '--lines', '1001']],
    [['terminals', 'wait', 't1', '--for', 'exit']],
    [['terminals', 'wait', 't1', '--timeout', '5']],
    [['terminals', 'wait', 't1', '--for', 'other', '--timeout', '5']],
    [['terminals', 'wait', 't1', '--for', 'exit', '--timeout', '601']],
    [['terminals', 'wait', 't1', '--for', 'exit', '--timeout', '1.5']],
    [['terminals', 'wait', 't1', '--for', 'exit', '--timeout', '5', '--other']],
    [['sessions', 'send', 's1']],
    [['sessions', 'send', 's1', 'deux', 'mots']],
    [['sessions', 'send', 's1', '  ']],
    [['sessions', 'send', 's1', 'x'.repeat(20_001)]],
    [['sessions', 'send', 's1', '\u0001'.repeat(20_000)]],
    [['sessions', 'send', 's1', 'x', '--wait']],
    [['sessions', 'send', 's1', 'x', '--timeout', '5']],
    [['sessions', 'send', 's1', 'x', '--wait', '--timeout', '601']],
  ])('refuse un usage invalide (%j)', (args) => {
    expect(packaged(...args)).toEqual({ error: expect.any(String) })
  })
})

describe('runCli', () => {
  let dir: string
  const output = () => ({ stdout: vi.fn<(text: string) => void>(), stderr: vi.fn<(text: string) => void>() })
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wu-cli-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('imprime l’aide sans contacter l’instance', async () => {
    const out = output()
    await expect(runCli({ help: true }, join(dir, 'absent.sock'), out)).resolves.toBe(0)
    expect(out.stdout).toHaveBeenCalledExactlyOnceWith(CLI_HELP)
  })

  it('refuse un usage invalide avec le code 2', async () => {
    const out = output()
    await expect(runCli({ error: 'Commande inconnue' }, join(dir, 'absent.sock'), out)).resolves.toBe(2)
    expect(JSON.parse(out.stderr.mock.calls[0]![0])).toEqual({ error: 'Commande inconnue' })
  })

  it('signale en JSON que l’appli n’est pas lancée', async () => {
    const out = output()
    await expect(runCli({ request: { command: 'projects.list' } }, join(dir, 'absent.sock'), out)).resolves.toBe(1)
    expect(JSON.parse(out.stderr.mock.calls[0]![0])).toEqual({ error: expect.stringContaining('pas lancé') })
  })

  it.each([
    [{ id: 's1', status: 'sent', state: 'working', reason: 'timeout' }, 124],
    [{ id: 's1', status: 'refused', state: 'error' }, 1],
    [{ id: 's1', status: 'sent', state: 'done' }, 0],
  ])('traduit la réponse de sessions send (%j) en code %i', async (data, code) => {
    const path = join(dir, 'cli.sock')
    const socket = await startCliSocket(path, async () => data, vi.fn())
    try {
      const request = { command: 'sessions.send', sessionId: 's1', message: 'x', timeoutSeconds: 1 } as const
      await expect(runCli({ request }, path, output())).resolves.toBe(code)
    } finally {
      await socket.close()
    }
  })

  it('sort avec le code 124 quand le délai de terminals wait expire', async () => {
    const path = join(dir, 'cli.sock')
    const data = { id: 't1', reason: 'timeout' }
    const socket = await startCliSocket(path, async () => data, vi.fn())
    try {
      const out = output()
      const request = { command: 'terminals.wait', terminalId: 't1', until: 'exit', timeoutSeconds: 1 } as const
      await expect(runCli({ request }, path, out)).resolves.toBe(124)
      expect(JSON.parse(out.stdout.mock.calls[0]![0])).toEqual(data)
    } finally {
      await socket.close()
    }
  })

  it('imprime le JSON renvoyé par l’instance, ou son erreur', async () => {
    const path = join(dir, 'cli.sock')
    const handle = vi.fn(async (request: { command: string }) => {
      if (request.command === 'tasks.list') throw new CliNotFoundError('Projet p9 inconnu')
      return [{ id: 'p1' }]
    })
    const socket = await startCliSocket(path, handle, vi.fn())
    try {
      const out = output()
      await expect(runCli({ request: { command: 'projects.list' } }, path, out)).resolves.toBe(0)
      expect(JSON.parse(out.stdout.mock.calls[0]![0])).toEqual([{ id: 'p1' }])

      const failed = output()
      await expect(runCli({ request: { command: 'tasks.list', projectId: 'p9' } }, path, failed)).resolves.toBe(1)
      expect(JSON.parse(failed.stderr.mock.calls[0]![0])).toEqual({ error: 'not_found' })
      expect(handle).toHaveBeenCalledWith({ command: 'tasks.list', projectId: 'p9' }, expect.any(AbortSignal))
    } finally {
      await socket.close()
    }
  })
})

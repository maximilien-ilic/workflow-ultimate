import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { MAX_RESULTS, searchSessions, sessionRoots } from './session-search'

const claudeId = '3b241101-e2bb-4255-8caf-4136c566a962'
const codexId = '45e16be1-e7ee-4554-8509-e25498772003'
const paneId = '9c858901-8a57-4791-81fe-4c455b099bc9'

const NEWER_MTIME = new Date('2026-12-05T10:00:00Z')
const OLDER_MTIME = new Date('2026-12-04T10:00:00Z')

let home: string
let roots: { claude: string; codex: string; scrollback: string }
let fakeRg: string

const matchEvent = (path: string, text: string) =>
  JSON.stringify({ type: 'match', data: { path: { text: path }, lines: { text: `${text}\n` } } })

// Un faux rg : il consigne ses arguments, un par ligne, puis rejoue la sortie --json préparée.
function installFakeRg(events: string[], exitCode = 0) {
  writeFileSync(join(home, 'out.json'), events.join('\n'))
  fakeRg = join(home, 'rg')
  writeFileSync(fakeRg, `#!/bin/sh\nprintf '%s\\n' "$@" > '${join(home, 'args.txt')}'\ncat '${join(home, 'out.json')}'\nexit ${exitCode}\n`)
  chmodSync(fakeRg, 0o755)
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'wu-search-'))
  roots = {
    claude: join(home, '.claude/projects'),
    codex: join(home, '.codex/sessions/2026/12/04'),
    scrollback: join(home, 'terminal-history'),
  }
  for (const root of Object.values(roots)) mkdirSync(root, { recursive: true })
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

it('passes the literal query as an argument array to ripgrep', async () => {
  installFakeRg([], 1)
  const query = '--files; $(touch hacked)'
  await searchSessions(query, roots, fakeRg)
  const args = readFileSync(join(home, 'args.txt'), 'utf8').trimEnd().split('\n')
  expect(args).toEqual(expect.arrayContaining(['-F', '--no-config', '--no-follow']))
  expect(args[args.indexOf('-e') + 1]).toBe(query)
  expect(args.slice(args.indexOf('--') + 1)).toEqual([roots.claude, roots.codex])
})

it('searches configured Claude and Codex homes and existing account folders', async () => {
  const claudeHome = join(home, 'claude-config')
  const codexHome = join(home, 'codex-home')
  const accounts = join(home, 'accounts')
  const claudeAccount = join(accounts, 'claude-code', claudeId)
  const codexAccount = join(accounts, 'codex', codexId)
  const configuredRoots = sessionRoots(home, roots.scrollback, {
    CLAUDE_CONFIG_DIR: claudeHome,
    CODEX_HOME: codexHome,
  }, accounts)
  const claudeFile = join(claudeAccount, 'projects', 'demo', `${paneId}.jsonl`)
  const codexFile = join(codexAccount, 'sessions', '2026', `${claudeId}.jsonl`)
  mkdirSync(join(claudeAccount, 'projects', 'demo'), { recursive: true })
  mkdirSync(join(codexAccount, 'sessions', '2026'), { recursive: true })
  mkdirSync(join(claudeHome, 'projects', 'default'), { recursive: true })
  mkdirSync(join(codexHome, 'sessions', '2026'), { recursive: true })
  const claudeLine = JSON.stringify({ cwd: '/work/demo', message: 'needle' })
  const codexLine = JSON.stringify({ cwd: '/work/codex', text: 'needle' })
  writeFileSync(claudeFile, claudeLine)
  writeFileSync(codexFile, `${JSON.stringify({ cwd: '/work/codex' })}\n${codexLine}`)
  // Les hits sont triés par date : des mtime explicites rendent l'ordre indépendant de l'horloge.
  utimesSync(claudeFile, NEWER_MTIME, NEWER_MTIME)
  utimesSync(codexFile, OLDER_MTIME, OLDER_MTIME)
  installFakeRg([matchEvent(claudeFile, claudeLine), matchEvent(codexFile, codexLine)])

  const { hits } = await searchSessions('needle', configuredRoots, fakeRg)
  expect(hits.map(({ source }) => source)).toEqual(['claude-code', 'codex'])
  const args = readFileSync(join(home, 'args.txt'), 'utf8').trimEnd().split('\n')
  expect(args.slice(args.indexOf('--') + 1)).toEqual(expect.arrayContaining([
    join(claudeHome, 'projects'), join(codexHome, 'sessions'),
    join(claudeAccount, 'projects'), join(codexAccount, 'sessions'),
  ]))
})

it('falls back to the home directories when config variables are unset', () => {
  expect(sessionRoots(home, roots.scrollback, {}, join(home, 'accounts'))).toMatchObject({
    claude: join(home, '.claude', 'projects'),
    codex: join(home, '.codex', 'sessions'),
  })
})

it('uses a configured Claude account directory only once', async () => {
  const accounts = join(home, 'accounts')
  const account = join(accounts, 'claude-code', claudeId)
  const claude = join(account, 'projects')
  const file = join(claude, 'demo', `${paneId}.jsonl`)
  mkdirSync(join(claude, 'demo'), { recursive: true })
  const line = JSON.stringify({ cwd: '/work/demo', message: 'needle' })
  writeFileSync(file, line)
  const accountRoots = {
    claude,
    codex: join(home, 'missing-codex'),
    scrollback: join(home, 'missing-scrollback'),
    accounts,
  }
  installFakeRg([matchEvent(file, line)])

  const { hits } = await searchSessions('needle', accountRoots, fakeRg)
  const args = readFileSync(join(home, 'args.txt'), 'utf8').trimEnd().split('\n')
  expect(args.slice(args.indexOf('--') + 1)).toEqual([claude])
  expect(hits).toEqual([expect.objectContaining({ source: 'claude-code', id: paneId, project: 'demo' })])
})

it('omits account roots nested under a broader Claude root', async () => {
  const broadRoot = join(home, 'data')
  const account = join(broadRoot, 'accounts', 'claude-code', claudeId, 'projects')
  const file = join(account, 'demo', `${paneId}.jsonl`)
  mkdirSync(join(account, 'demo'), { recursive: true })
  const line = JSON.stringify({ cwd: '/work/demo', message: 'needle' })
  writeFileSync(file, line)
  installFakeRg([matchEvent(file, line)])

  const result = await searchSessions('needle', {
    claude: broadRoot, codex: join(home, 'missing-codex'),
    scrollback: join(home, 'missing-scrollback'), accounts: join(broadRoot, 'accounts'),
  }, fakeRg)
  const args = readFileSync(join(home, 'args.txt'), 'utf8').trimEnd().split('\n')
  expect(args.slice(args.indexOf('--') + 1)).toEqual([broadRoot])
  expect(result.hits).toEqual([expect.objectContaining({ source: 'claude-code', id: paneId, project: 'demo' })])
})

it('ignores symbolic links in the Claude account folders', async () => {
  const accounts = join(home, 'accounts')
  const linkedAccount = join(accounts, 'claude-code', claudeId)
  const targetAccount = join(home, 'target-account')
  const file = join(linkedAccount, 'projects', 'demo', `${paneId}.jsonl`)
  mkdirSync(join(targetAccount, 'projects', 'demo'), { recursive: true })
  mkdirSync(dirname(linkedAccount), { recursive: true })
  symlinkSync(targetAccount, linkedAccount)
  const line = JSON.stringify({ cwd: '/work/demo', message: 'needle' })
  writeFileSync(join(targetAccount, 'projects', 'demo', `${paneId}.jsonl`), line)
  installFakeRg([matchEvent(file, line)])

  const result = await searchSessions('needle', {
    claude: join(home, 'missing-claude'), codex: join(home, 'missing-codex'),
    scrollback: join(home, 'missing-scrollback'), accounts,
  }, fakeRg)
  const args = readFileSync(join(home, 'args.txt'), 'utf8').trimEnd().split('\n')
  expect(args).not.toContain(join(targetAccount, 'projects'))
  expect(result.hits).toEqual([])
})

it('falls back when config directory variables are relative', () => {
  expect(sessionRoots(home, roots.scrollback, {
    CLAUDE_CONFIG_DIR: 'relative/claude',
    CODEX_HOME: 'relative/codex',
  })).toMatchObject({
    claude: join(home, '.claude', 'projects'),
    codex: join(home, '.codex', 'sessions'),
  })
})

it('does not perform an implicit ripgrep search when the journal roots are missing', async () => {
  installFakeRg([], 1)
  rmSync(roots.claude, { recursive: true })
  rmSync(roots.codex, { recursive: true })
  rmSync(roots.scrollback, { recursive: true })

  await expect(searchSessions('migration', roots, fakeRg)).resolves.toEqual({ hits: [], unavailable: false })
  const args = readFileSync(join(home, 'args.txt'), 'utf8').trimEnd().split('\n')
  expect(args).toContain('--version')
  expect(args).not.toContain('-e')
})

it('describes a Claude Code hit with its session, project, date and excerpt', async () => {
  const file = join(roots.claude, '-home-x-demo', `${claudeId}.jsonl`)
  mkdirSync(join(roots.claude, '-home-x-demo'))
  const line = JSON.stringify({ cwd: '/home/x/demo', message: `${'a'.repeat(300)} migration ratée ${'b'.repeat(300)}` })
  writeFileSync(file, line)
  installFakeRg([matchEvent(file, line)])
  const { hits } = await searchSessions('Migration', roots, fakeRg)
  expect(hits).toHaveLength(1)
  expect(hits[0]).toMatchObject({ source: 'claude-code', id: claudeId, project: 'demo' })
  expect(hits[0]?.excerpt).toContain('migration ratée')
  expect(hits[0]?.excerpt.length).toBeLessThan(200)
  expect(Number.isNaN(Date.parse(hits[0]?.date ?? ''))).toBe(false)
})

it('searches the decoded text of a journal, so a quote or backslash in the query matches', async () => {
  const file = join(roots.claude, '-home-x-demo', `${claudeId}.jsonl`)
  mkdirSync(join(roots.claude, '-home-x-demo'))
  const line = JSON.stringify({ cwd: '/home/x/demo', message: 'erreur "EACCES" dans C:\\tmp' })
  writeFileSync(file, line)
  installFakeRg([matchEvent(file, line)])
  const { hits } = await searchSessions('"EACCES" dans C:\\tmp', roots, fakeRg)
  const args = readFileSync(join(home, 'args.txt'), 'utf8').trimEnd().split('\n')
  expect(args).toContain(JSON.stringify('"EACCES" dans C:\\tmp').slice(1, -1))
  expect(hits[0]?.excerpt).toContain('erreur "EACCES" dans C:\\tmp')
  // Un guillemet seul ne doit pas correspondre à la structure JSON.
  installFakeRg([matchEvent(file, line)])
  await expect(searchSessions('"cwd"', roots, fakeRg)).resolves.toEqual({ hits: [], unavailable: false })
})

it('reads the project of a Codex session from its first line', async () => {
  const file = join(roots.codex, `rollout-2026-12-04T10-00-00-${codexId}.jsonl`)
  const meta = JSON.stringify({ type: 'session_meta', payload: { cwd: '/home/x/codex-proj' } })
  const line = JSON.stringify({ text: 'cherche le bug' })
  writeFileSync(file, `${meta}\n${line}\n`)
  installFakeRg([matchEvent(file, line)])
  const { hits } = await searchSessions('bug', roots, fakeRg)
  expect(hits[0]).toMatchObject({ source: 'codex', id: codexId, project: 'codex-proj' })
})

it('rejects candidates in sibling directories and across symbolic links', async () => {
  const sibling = `${roots.codex}-archive`
  mkdirSync(sibling)
  const outside = join(sibling, `${codexId}.jsonl`)
  const content = JSON.stringify({ cwd: '/home/x/outside', text: 'migration' })
  writeFileSync(outside, content)
  const linkedDirectory = join(roots.codex, 'linked')
  symlinkSync(sibling, linkedDirectory)
  const link = join(roots.codex, `rollout-${codexId}.jsonl`)
  symlinkSync(outside, link)
  installFakeRg([outside, join(linkedDirectory, `${codexId}.jsonl`), link].map((path) => matchEvent(path, content)))

  await expect(searchSessions('migration', roots, fakeRg)).resolves.toEqual({ hits: [], unavailable: false })
})

it('decodes and cleans a saved scrollback', async () => {
  const file = join(roots.scrollback, `${paneId}.json`)
  const content = JSON.stringify({ cwd: '/home/x/shell-proj', cols: 80, rows: 24, data: '\u001b[32mOK\u001b[0m build échoué\r\n' })
  writeFileSync(file, content)
  installFakeRg([matchEvent(file, content)])
  const { hits } = await searchSessions('échoué', roots, fakeRg)
  expect(hits[0]).toMatchObject({ source: 'terminal', id: paneId, project: 'shell-proj', excerpt: 'OK build échoué' })
})

it('matches quoted terminal text after JSON decoding and ignores history metadata', async () => {
  const file = join(roots.scrollback, `${paneId}.json`)
  const text = 'status: "ready"'
  writeFileSync(file, JSON.stringify({
    cwd: '/home/x/metadata', cols: 80, rows: 24, data: 'status: \u001b[32m"ready"\u001b[0m\r\n',
  }))
  installFakeRg([], 1)
  const linked = join(roots.scrollback, `${codexId}.json`)
  symlinkSync(file, linked)

  const { hits } = await searchSessions(text, roots, fakeRg)
  expect(hits).toEqual([expect.objectContaining({ source: 'terminal', id: paneId, excerpt: text })])
  await expect(searchSessions('metadata', roots, fakeRg)).resolves.toEqual({ hits: [], unavailable: false })
})

it('ignores files that are not sessions and caps the result count', async () => {
  const layout = join(roots.scrollback, 'layout.json')
  writeFileSync(layout, '{}')
  const events = [matchEvent(layout, 'x'), matchEvent(join(roots.claude, 'x', claudeId, 'subagents', 'a.jsonl'), 'x')]
  for (let i = 0; i < MAX_RESULTS + 5; i++) {
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
    const file = join(roots.claude, 'p', `${id}.jsonl`)
    mkdirSync(join(roots.claude, 'p'), { recursive: true })
    writeFileSync(file, '{}')
    events.push(matchEvent(file, '{"cwd":"/a/p","message":"x"}'))
  }
  installFakeRg(events)
  const { hits } = await searchSessions('x', roots, fakeRg)
  expect(hits).toHaveLength(MAX_RESULTS)
  expect(hits.every(({ source }) => source === 'claude-code')).toBe(true)
})

it('returns no hit when ripgrep finds nothing and reports a missing ripgrep', async () => {
  installFakeRg([], 1)
  expect(await searchSessions('rien', roots, fakeRg)).toEqual({ hits: [], unavailable: false })
  expect(await searchSessions('rien', roots, join(home, 'absent-rg'))).toEqual({ hits: [], unavailable: true })
})

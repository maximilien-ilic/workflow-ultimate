import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { EveningReview, MorningBriefing } from '../../../shared/briefing'

const handlers = new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>()
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: never) => handlers.set(channel, fn) },
  app: { isPackaged: true },
  BrowserWindow: class {},
}))
vi.mock('../review/pull-request', () => ({ gh: vi.fn() }))
vi.mock('../projects/registry', () => ({ checkedProjectPath: vi.fn().mockResolvedValue('/projet') }))
vi.mock('../memory/ipc', () => ({ writeDailyNote: vi.fn() }))
const { registerBriefing, MAX_QUESTS } = await import('./briefing')
const { createActivityLog } = await import('./activity-log')
const { createTasks } = await import('../orchestration/tasks')
const { gh } = await import('../review/pull-request')
const { writeDailyNote } = await import('../memory/ipc')
const { openDatabase } = await import('../shell/db')
const { migrations } = await import('../shell/migrations')
const { rendererUrl } = await import('../shell/window')

const event = { sender: {}, senderFrame: { url: rendererUrl(), parent: null } }
const call = <T>(channel: string, req: unknown) => handlers.get(channel)!(event, req) as Promise<T>
const projectId = '5d0a2f5e-4c7a-4f0e-9d0c-6f1a8f1c2b11'
const HOUR_MS = 3_600_000
const NOON = new Date(2026, 11, 8, 12).getTime()

let dir: string
let db: DatabaseSync
let now = NOON
const savedEnv = process.env['XDG_CONFIG_HOME']

beforeEach(() => {
  handlers.clear()
  now = NOON
  dir = mkdtempSync(join(tmpdir(), 'wu-briefing-'))
  process.env['XDG_CONFIG_HOME'] = join(dir, 'config')
  db = openDatabase(join(dir, 'app.db'), migrations)
  db.prepare("INSERT INTO projects (id, name, path, git_dir, added_at, github_repo) VALUES (?, 'p', '/projet', '/projet/.git', 1, 'example/projet')").run(projectId)
  vi.mocked(gh).mockReset().mockResolvedValue({ stdout: 'null', error: '', code: 0 })
  vi.mocked(writeDailyNote).mockReset().mockReturnValue(null)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
  if (savedEnv === undefined) delete process.env['XDG_CONFIG_HOME']
  else process.env['XDG_CONFIG_HOME'] = savedEnv
})

function setup() {
  const activity = createActivityLog(db, () => now)
  registerBriefing(db, activity, () => now)
  return activity
}
const addTasks = (...titles: string[]) => titles.forEach((title) => createTasks(db).create(projectId, { title, body: '' }))
const session = (cwd: string, state: 'done' | 'waiting' | 'error', at = now) =>
  ({ id: `${cwd}-${state}-${at}`, agent: 'codex', cwd, state, createdAt: at, updatedAt: at }) as never

it('le briefing du matin résume le travail, le boss et trois quêtes, une fois par jour', async () => {
  const activity = setup()
  now = NOON - 10 * HOUR_MS
  activity.recordSession(session('/w/agent-nuit', 'done'))
  now = NOON
  addTasks('Un', 'Deux', 'Trois', 'Quatre')
  vi.mocked(gh).mockResolvedValue({
    stdout: JSON.stringify({ title: 'Après la v1', url: 'https://github.com/example/projet/milestone/2', closed: 3, open: 5 }),
    error: '', code: 0,
  })

  const morning = await call<MorningBriefing>('briefing:morning', { projectId })
  expect(morning.due).toBe(true)
  expect(morning.away.items.map(({ subject }) => subject)).toEqual(['agent-nuit'])
  expect(morning.boss).toEqual({ title: 'Après la v1', url: 'https://github.com/example/projet/milestone/2', closed: 3, total: 8 })
  expect(morning.quests.map(({ title }) => title)).toEqual(['Un', 'Deux', 'Trois'])
  expect(morning.quests).toHaveLength(MAX_QUESTS)
  expect(vi.mocked(gh).mock.calls[0]?.[1]).toContain('repos/example/projet/milestones?state=open&sort=due_on&direction=asc&per_page=1')

  await call('briefing:acknowledge', {})
  expect((await call<MorningBriefing>('briefing:morning', { projectId })).due).toBe(false)
  now += 24 * HOUR_MS
  expect((await call<MorningBriefing>('briefing:morning', { projectId })).due).toBe(true)
})

it('le briefing garde le résumé et les quêtes quand GitHub répond mal', async () => {
  setup()
  addTasks('Un')
  vi.mocked(gh).mockResolvedValue({ stdout: '', error: 'gh: Not Found (HTTP 404)', code: 1 })
  const morning = await call<MorningBriefing>('briefing:morning', { projectId })
  expect(morning.boss).toBeNull()
  expect(morning.bossError).toBe('gh: Not Found (HTTP 404)')
  expect(morning.quests).toHaveLength(1)

  db.prepare('UPDATE projects SET github_repo = NULL WHERE id = ?').run(projectId)
  vi.mocked(gh).mockClear()
  expect((await call<MorningBriefing>('briefing:morning', { projectId })).bossError).toBeNull()
  expect(gh).not.toHaveBeenCalled()
})

it("le bilan du soir liste le fait, le bloqué et le levier, et s'écrit dans la note du jour", async () => {
  const activity = setup()
  now = NOON - 30 * HOUR_MS
  activity.recordSession(session('/w/hier', 'done'))
  now = NOON
  activity.recordSession(session('/w/agent-fini', 'done'))
  activity.recordPullRequest('feat/1-x', { number: 7, state: 'MERGED', url: 'https://github.com/example/projet/pull/7', ci: null } as never, null)
  for (const [cwd, state] of [['/w/agent-attend', 'waiting'], ['/w/agent-casse', 'error']] as const)
    db.prepare('INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(`${cwd}-id`, 'codex', cwd, state, now, now)
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('vieux', 'codex', '/w/vieux', 'waiting', 1, 1)").run()
  addTasks('Prochain levier', 'Autre')
  vi.mocked(writeDailyNote).mockReturnValue('/coffre/Journal/2026-12-08.md')

  const review = await call<EveningReview>('briefing:evening', { projectId })
  expect(review.done).toEqual(['PR #7 fusionnée (feat/1-x)', 'agent-fini : agent terminé'])
  expect(review.blocked.sort()).toEqual(['agent-attend : attend une réponse', 'agent-casse : en erreur'])
  expect(review.lever).toBe('Prochain levier')
  expect(review.note).toBe('/coffre/Journal/2026-12-08.md')
  expect(review.text).toBe([
    '## Bilan du soir', '', '### Fait', '- PR #7 fusionnée (feat/1-x)', '- agent-fini : agent terminé', '',
    '### Bloqué', ...review.blocked.map((line) => `- ${line}`), '', '### Levier de demain', '- Prochain levier',
  ].join('\n'))
  expect(writeDailyNote).toHaveBeenCalledWith(db, projectId, '2026-12-08', review.text)
})

it("le bilan reste affiché sans note quand la mémoire est désactivée ou refuse l'écriture", async () => {
  setup()
  const none = await call<EveningReview>('briefing:evening', { projectId })
  expect(none).toMatchObject({ done: [], blocked: [], lever: null, note: null, noteError: null })
  expect(none.text).toContain('- Rien de terminé aujourd’hui.')

  vi.mocked(writeDailyNote).mockImplementation(() => { throw new Error('Bilan refusé') })
  expect(await call<EveningReview>('briefing:evening', { projectId })).toMatchObject({ note: null, noteError: 'Bilan refusé' })
})

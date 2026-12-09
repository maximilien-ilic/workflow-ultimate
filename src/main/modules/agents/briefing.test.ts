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
// Les worktrees sous /w/b appartiennent au projet B, les autres au projet A.
vi.mock('../projects/registry', () => ({
  checkedProjectPath: vi.fn().mockResolvedValue('/projet'),
  repoInfo: vi.fn(async (cwd: string) => ({ gitDir: cwd.startsWith('/w/b') ? '/b/.git' : '/projet/.git' })),
}))
vi.mock('../memory/ipc', () => ({ dailyNotePath: vi.fn(), writeDailyNote: vi.fn() }))
const { registerBriefing, MAX_PROPOSED_QUESTS } = await import('./briefing')
const { createActivityLog } = await import('./activity-log')
const { createTasks } = await import('../orchestration/tasks')
const { gh } = await import('../review/pull-request')
const { dailyNotePath, writeDailyNote } = await import('../memory/ipc')
const { openDatabase } = await import('../shell/db')
const { migrations } = await import('../shell/migrations')
const { rendererUrl } = await import('../shell/window')

const event = { sender: {}, senderFrame: { url: rendererUrl(), parent: null } }
const call = <T>(channel: string, req: unknown) => handlers.get(channel)!(event, req) as Promise<T>
const projectId = '5d0a2f5e-4c7a-4f0e-9d0c-6f1a8f1c2b11'
const otherProjectId = '7c1b3e9a-2d4f-4a6b-8c0d-1e2f3a4b5c6d'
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
  db.prepare("INSERT INTO projects (id, name, path, git_dir, added_at) VALUES (?, 'b', '/b', '/b/.git', 1)").run(otherProjectId)
  vi.mocked(dailyNotePath).mockReset().mockReturnValue(null)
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
const session = (cwd: string, state: 'done' | 'waiting' | 'error', at = now, id = `${cwd}-${state}-${at}`) =>
  ({ id, agent: 'codex', cwd, state, createdAt: at, updatedAt: at }) as never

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
  expect(morning.proposedQuests.map(({ title }) => title)).toEqual(['Un', 'Deux', 'Trois'])
  expect(morning.proposedQuests).toHaveLength(MAX_PROPOSED_QUESTS)
  expect(vi.mocked(gh).mock.calls[0]?.[1]).toContain('repos/example/projet/milestones?state=open&sort=due_on&direction=asc&per_page=1')

  await call('briefing:acknowledge', {})
  expect((await call<MorningBriefing>('briefing:morning', { projectId })).due).toBe(false)
  now += 24 * HOUR_MS
  expect((await call<MorningBriefing>('briefing:morning', { projectId })).due).toBe(true)
})

it("l'acquittement couvre les événements du briefing affiché : ceux arrivés ensuite restent pour le jour suivant", async () => {
  const activity = setup()
  now = NOON - HOUR_MS
  activity.recordSession(session('/w/avant', 'done'))
  now = NOON
  const morning = await call<MorningBriefing>('briefing:morning', { projectId })
  expect(morning.computedAt).toBe(NOON)
  expect(morning.away.items.map(({ subject }) => subject)).toEqual(['avant'])

  now = NOON + 1000
  activity.recordSession(session('/w/pendant', 'done'))
  now = NOON + 5000
  await call('briefing:acknowledge', { through: morning.computedAt })
  expect((await call<MorningBriefing>('briefing:morning', { projectId })).due).toBe(false)

  now += 24 * HOUR_MS
  const next = await call<MorningBriefing>('briefing:morning', { projectId })
  expect(next.due).toBe(true)
  expect(next.away.items.map(({ subject }) => subject)).toEqual(['pendant'])
})

it("un briefing lu après minuit reste masqué le reste de la journée, même calculé la veille", async () => {
  setup()
  now = new Date(2026, 11, 8, 23, 59, 58).getTime()
  const morning = await call<MorningBriefing>('briefing:morning', { projectId })
  now = new Date(2026, 11, 9, 0, 0, 10).getTime()
  await call('briefing:acknowledge', { through: morning.computedAt })
  now = new Date(2026, 11, 9, 8).getTime()
  expect((await call<MorningBriefing>('briefing:morning', { projectId })).due).toBe(false)
  now = new Date(2026, 11, 10, 8).getTime()
  expect((await call<MorningBriefing>('briefing:morning', { projectId })).due).toBe(true)
})

it("l'acquittement ne recule jamais : un `through` plus ancien que le précédent est ignoré", async () => {
  const activity = setup()
  now = NOON - 2 * HOUR_MS
  activity.recordSession(session('/w/deja-lu', 'done'))
  now = NOON
  await call('briefing:acknowledge', { through: NOON })
  now = NOON + HOUR_MS
  activity.recordSession(session('/w/apres', 'done'))
  now = NOON + 2 * HOUR_MS
  await call('briefing:acknowledge', { through: NOON - 5 * HOUR_MS })
  now += 24 * HOUR_MS
  const next = await call<MorningBriefing>('briefing:morning', { projectId })
  expect(next.away.items.map(({ subject }) => subject)).toEqual(['apres'])
})

it('le briefing garde le résumé et les quêtes quand GitHub répond mal', async () => {
  setup()
  addTasks('Un')
  vi.mocked(gh).mockResolvedValue({ stdout: '', error: 'gh: Not Found (HTTP 404)', code: 1 })
  const morning = await call<MorningBriefing>('briefing:morning', { projectId })
  expect(morning.boss).toBeNull()
  expect(morning.bossError).toBe('gh: Not Found (HTTP 404)')
  expect(morning.proposedQuests).toHaveLength(1)

  db.prepare('UPDATE projects SET github_repo = NULL WHERE id = ?').run(projectId)
  vi.mocked(gh).mockClear()
  expect((await call<MorningBriefing>('briefing:morning', { projectId })).bossError).toBeNull()
  expect(gh).not.toHaveBeenCalled()
})

const insertSession = (cwd: string, state: string, id = `${cwd}-id`, at = now) =>
  db.prepare('INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, 'codex', cwd, state, at, at)
const pr = (number: number, ci: string | null = null) => ({ number, state: 'MERGED', url: `https://github.com/example/projet/pull/${number}`, ci }) as never

it('le bilan du soir ne garde que les agents et les PR du projet, sans rien écrire', async () => {
  const activity = setup()
  now = NOON - 30 * HOUR_MS
  insertSession('/w/hier', 'done', 'hier')
  activity.recordSession(session('/w/hier', 'done'))
  now = NOON
  for (const cwd of ['/w/agent-fini', '/w/b/agent-autre']) {
    insertSession(cwd, 'done', cwd)
    activity.recordSession(session(cwd, 'done', now, cwd))
  }
  createTasks(db).create(projectId, { title: 'Prochain levier', body: '' })
  createTasks(db).create(projectId, { title: 'Autre', body: '' })
  createTasks(db).create(otherProjectId, { title: 'Levier de B', body: '' })
  db.prepare("UPDATE tasks SET agent_branch = 'feat/1-x' WHERE project_id = ? AND title = 'Autre'").run(projectId)
  activity.recordPullRequest(projectId, 'feat/1-x', pr(7), null)
  activity.recordPullRequest(otherProjectId, 'feat/1-x', pr(7), null)
  activity.recordPullRequest(otherProjectId, 'feat/2-y', pr(8), null)
  for (const [cwd, state] of [['/w/agent-attend', 'waiting'], ['/w/agent-casse', 'error'], ['/w/b/attend-b', 'waiting']] as const)
    insertSession(cwd, state)
  insertSession('/w/vieux', 'waiting', 'vieux', 1)
  vi.mocked(dailyNotePath).mockReturnValue('/coffre/Journal/2026-12-08.md')

  const review = await call<EveningReview>('briefing:evening', { projectId })
  expect(review.done).toEqual(['PR #7 fusionnée (feat/1-x)', 'agent-fini : agent terminé'])
  expect(review.blocked.sort()).toEqual(['agent-attend : attend une réponse', 'agent-casse : en erreur'])
  expect(review.lever).toBe('Prochain levier')
  expect(review.target).toBe('/coffre/Journal/2026-12-08.md')
  expect(review).toMatchObject({ note: null, noteError: null })
  expect(review.text).toBe([
    '## Bilan du soir', '', '### Fait', '- PR #7 fusionnée (feat/1-x)', '- agent-fini : agent terminé', '',
    '### Bloqué', ...review.blocked.map((line) => `- ${line}`), '', '### Levier de demain', '- Prochain levier',
  ].join('\n'))
  expect(writeDailyNote).not.toHaveBeenCalled()
  expect(dailyNotePath).toHaveBeenCalledWith(db, projectId, '2026-12-08')
})

it('n’attribue pas une PR historique sans projet, que le résumé d’absence garde avec sa CI', async () => {
  const activity = setup()
  createTasks(db).create(projectId, { title: 'Tâche', body: '' })
  db.prepare("UPDATE tasks SET agent_branch = 'feat/1-x' WHERE project_id = ?").run(projectId)
  db.prepare("INSERT INTO activity_log (at, kind, subject) VALUES (?, 'pr', 'PR #7 fusionnée (feat/1-x)')").run(now)
  activity.recordPullRequest(otherProjectId, 'feat/1-x', pr(8, 'pass'), null)

  expect((await call<EveningReview>('briefing:evening', { projectId })).done).toEqual([])
  expect((await call<EveningReview>('briefing:evening', { projectId: otherProjectId })).done).toEqual(['PR #8 fusionnée (feat/1-x)'])
  expect((await call<MorningBriefing>('briefing:morning', { projectId })).away.counts).toMatchObject({ pr: 2, ci: 1 })
})

const NOTE = '/coffre/Journal/2026-12-08.md'

it("l'écriture du bilan se fait sur demande, avec la note ou la raison du refus", async () => {
  setup()
  vi.mocked(dailyNotePath).mockReturnValue(NOTE)
  vi.mocked(writeDailyNote).mockReturnValue(NOTE)
  const preview = await call<EveningReview>('briefing:evening', { projectId })
  const written = await call<EveningReview>('briefing:writeEvening', { projectId })
  expect(written.note).toBe(NOTE)
  expect(writeDailyNote).toHaveBeenCalledWith(db, projectId, '2026-12-08', preview.text)

  vi.mocked(writeDailyNote).mockImplementation(() => { throw new Error('Bilan refusé') })
  expect(await call<EveningReview>('briefing:writeEvening', { projectId })).toMatchObject({ note: null, noteError: 'Bilan refusé' })
})

it("le clic écrit le texte et la date de l'aperçu, même si l'activité ou le jour ont changé depuis", async () => {
  const activity = setup()
  vi.mocked(dailyNotePath).mockReturnValue(NOTE)
  vi.mocked(writeDailyNote).mockReturnValue(NOTE)
  now = new Date(2026, 11, 8, 23, 59).getTime()
  const preview = await call<EveningReview>('briefing:evening', { projectId })
  expect(preview.done).toEqual([])

  activity.recordSession(session('/w/agent-fini', 'done'))
  addTasks('Nouvelle tâche')
  now = new Date(2026, 11, 9, 0, 1).getTime()
  await call('briefing:writeEvening', { projectId })
  expect(writeDailyNote).toHaveBeenCalledOnce()
  expect(writeDailyNote).toHaveBeenCalledWith(db, projectId, '2026-12-08', preview.text)
  expect(preview.text).not.toContain('Nouvelle tâche')
})

it("un coffre changé depuis l'aperçu n'est jamais écrit : un nouvel aperçu est demandé", async () => {
  setup()
  vi.mocked(dailyNotePath).mockReturnValue(NOTE)
  await call('briefing:evening', { projectId })
  vi.mocked(dailyNotePath).mockReturnValue('/autre-coffre/Journal/2026-12-08.md')
  expect(await call<EveningReview>('briefing:writeEvening', { projectId })).toMatchObject({ note: null, noteError: expect.stringContaining('nouvel aperçu') as string })
  expect(writeDailyNote).not.toHaveBeenCalled()
})

it("rien n'est écrit sans aperçu préalable du projet", async () => {
  setup()
  await call('briefing:evening', { projectId: otherProjectId })
  await expect(call('briefing:writeEvening', { projectId })).rejects.toThrow('aperçu')
  expect(writeDailyNote).not.toHaveBeenCalled()
})

it("sans coffre configuré, le bilan n'a pas de destination", async () => {
  setup()
  const none = await call<EveningReview>('briefing:evening', { projectId })
  expect(none).toMatchObject({ done: [], blocked: [], lever: null, target: null, note: null, noteError: null })
  expect(none.text).toContain('- Rien de terminé aujourd’hui.')
})

import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentCredits } from '../../../shared/credits'
import type { ScheduledPrompt } from '../../../shared/schedule'

const handlers = new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>()
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: never) => handlers.set(channel, fn) },
  app: { isPackaged: true },
  BrowserWindow: class {},
}))
const { createAutomation, RESUME_MARGIN_MS, RESUME_PROMPT } = await import('./automation')
const { openDatabase } = await import('../shell/db')
const { migrations } = await import('../shell/migrations')
const { rendererUrl } = await import('../shell/window')

const sender = { send: vi.fn(), once: vi.fn(), isDestroyed: () => false }
const event = { sender, senderFrame: { url: rendererUrl(), parent: null } }
const call = <T>(channel: string, req: unknown) => handlers.get(channel)!(event, req) as Promise<T>
const session = '0b0e7a62-3f4f-4d7a-9a55-9c1a5b9f1d11'
const HOUR_MS = 3_600_000

let dir: string
let db: DatabaseSync
let stop: () => void | Promise<void>
const sendPrompt = vi.fn()
// Dossier de config d'un compte Codex de test.
const accountEnv = (_agent: string, account: string) => ({ CODEX_HOME: join(dir, account) })
const interrupt = vi.fn()

// Faux `codex app-server` : renvoie une fenêtre à `used` %, qui se renouvelle dans une heure
// (ou dans le nombre d'heures écrit dans `$CODEX_HOME/hours` pour un compte ; s'arrête sans répondre si ce n'est pas un nombre).
function fakeCodex(used: number): string {
  const file = join(dir, 'codex')
  writeFileSync(file, `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const m = JSON.parse(line)
  let hours = 1
  try { hours = Number(require('node:fs').readFileSync(process.env.CODEX_HOME + '/hours', 'utf8')) } catch {}
  if (Number.isNaN(hours)) process.exit(1)
  let delay = 0
  try { delay = Number(require('node:fs').readFileSync(process.env.CODEX_HOME + '/delay', 'utf8')) } catch {}
  if (m.method === 'initialize') console.log(JSON.stringify({ id: m.id, result: {} }))
  if (m.method === 'account/rateLimits/read') setTimeout(() => console.log(JSON.stringify({ id: m.id, result: { rateLimits: {
    primary: { usedPercent: ${used}, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 * hours } } } })), delay)
})`)
  chmodSync(file, 0o755)
  return file
}

function setup(used: number) {
  const automation = createAutomation(db, { accountEnv, codexBin: fakeCodex(used) })
  stop = automation.start({ sendPrompt, interrupt }).stop
  return automation
}

beforeEach(() => {
  handlers.clear()
  sendPrompt.mockReset().mockResolvedValue(undefined)
  interrupt.mockReset().mockResolvedValue(undefined)
  dir = mkdtempSync(join(tmpdir(), 'wu-automation-'))
  db = openDatabase(join(dir, 'app.db'), migrations)
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'codex', '/w', 'done', 1, 1)").run(session)
})
afterEach(() => {
  stop()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

it('programme la reprise une marge après l’heure annoncée quand le quota est épuisé', async () => {
  setup(100)
  const credits = await call<AgentCredits[]>('credits:get', { refresh: true })
  expect(credits.find(({ agent }) => agent === 'codex')).toMatchObject({ status: 'known' })
  const [item] = await call<ScheduledPrompt[]>('schedule:armResume', { sessionId: session })
  expect(item).toMatchObject({ kind: 'resume', prompt: RESUME_PROMPT, state: 'pending' })
  expect(item!.runAt).toBeGreaterThan(Date.now() + HOUR_MS - 5_000)
  expect(item!.runAt).toBeLessThan(Date.now() + HOUR_MS + RESUME_MARGIN_MS + 5_000)
  await expect(call('schedule:armResume', { sessionId: session })).rejects.toThrow(/déjà programmée/)
})

it('refuse la reprise si le quota n’est pas épuisé ou la session inconnue', async () => {
  setup(30)
  await call('credits:get', { refresh: true })
  await expect(call('schedule:armResume', { sessionId: session })).rejects.toThrow(/Aucune heure/)
  await expect(call('schedule:armResume', { sessionId: crypto.randomUUID() })).rejects.toThrow(/inconnue/)
})

it('programme puis annule un prompt, et valide la requête', async () => {
  setup(30)
  const runAt = Date.now() + HOUR_MS
  const [item] = await call<ScheduledPrompt[]>('schedule:add', { sessionId: session, prompt: ' relis ', runAt })
  expect(item).toMatchObject({ kind: 'prompt', prompt: 'relis', runAt })
  expect(await call<ScheduledPrompt[]>('schedule:cancel', { id: item!.id })).toMatchObject([{ state: 'cancelled' }])
  await expect(call('schedule:add', { sessionId: session, prompt: '  ', runAt })).rejects.toThrow()
  await expect(call('schedule:add', { sessionId: session, prompt: 'x', runAt: Date.now() - 1 })).rejects.toThrow(/passée/)
})

it('clôt une exécution à la fin du tour de sa session, notée interrompue après une interruption', async () => {
  const other = '0b0e7a62-3f4f-4d7a-9a55-9c1a5b9f1d12'
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'codex', '/w', 'working', 1, 1)").run(other)
  const scheduling = createAutomation(db, { accountEnv, codexBin: fakeCodex(30) }).start({ sendPrompt, interrupt })
  stop = scheduling.stop
  const running = db.prepare(`INSERT INTO scheduled_prompts (session_id, kind, prompt, run_at, state, created_at, started_at)
    VALUES (?, 'prompt', 'go', 1, 'sent', 1, 1)`)
  const cancelled = Number(running.run(session).lastInsertRowid)
  running.run(other)

  expect(await call<ScheduledPrompt[]>('schedule:interrupt', { id: cancelled })).toContainEqual(expect.objectContaining({ id: cancelled, result: null }))
  expect(interrupt).toHaveBeenCalledExactlyOnceWith(session)
  scheduling.onSessionState({ id: session, state: 'done' })
  expect(await call<ScheduledPrompt[]>('schedule:list', {})).toContainEqual(expect.objectContaining({ id: cancelled, result: 'interrupted' }))
  scheduling.onSessionState({ id: other, state: 'working' })
  scheduling.onSessionState({ id: other, state: 'done' })
  expect(await call<ScheduledPrompt[]>('schedule:list', {})).toContainEqual(expect.objectContaining({ sessionId: other, result: 'done' }))
})

it('résume le journal local depuis l’heure demandée', async () => {
  const automation = setup(30)
  automation.activity.recordSession({ id: session, agent: 'codex', cwd: '/w', state: 'waiting', terminalId: null, updatedAt: 1 })
  const summary = await call<{ counts: Record<string, number> }>('away:summary', { since: 0 })
  expect(summary.counts['question']).toBe(1)
})

it('la fermeture interrompt une lecture Codex en cours et laisse le quota inconnu', async () => {
  const silent = join(dir, 'codex')
  writeFileSync(silent, '#!/usr/bin/env node\nsetInterval(() => {}, 1000)\n')
  chmodSync(silent, 0o755)
  const automation = createAutomation(db, { accountEnv, codexBin: silent })
  stop = automation.start({ sendPrompt, interrupt }).stop
  const reading = automation.credits.refresh()
  await stop()
  const credits = await reading
  expect(credits.find(({ agent }) => agent === 'codex')).toMatchObject({ status: 'unknown', reason: expect.stringContaining('annulée') })
})

it('l’arrêt n’attend la fin du processus de quota que s’il y a une lecture en cours', async () => {
  const automation = setup(30)
  await call('credits:get', { refresh: true })
  await expect(stop()).resolves.toBeUndefined()
  stop = () => Promise.resolve() // afterEach rappelle stop
  expect(automation.credits.get()).toHaveLength(2)
})

it('n’envoie un prompt programmé ou une reprise qu’à une session terminée', async () => {
  const automation = createAutomation(db, { accountEnv, codexBin: fakeCodex(30) })
  const soon = Date.now() + 300
  const insert = db.prepare("INSERT INTO scheduled_prompts (session_id, kind, prompt, run_at, state, created_at) VALUES (?, ?, 'go', ?, 'pending', ?)")
  insert.run(session, 'prompt', soon, Date.now())
  stop = automation.start({ sendPrompt, interrupt }).stop
  await vi.waitFor(() => expect(sendPrompt).toHaveBeenCalledTimes(1))
  expect(sendPrompt).toHaveBeenCalledWith(session, 'go', ['done'], undefined)
  await stop()
  // même règle pour une reprise
  sendPrompt.mockClear()
  insert.run(session, 'resume', Date.now() + 300, Date.now())
  stop = createAutomation(db, { accountEnv, codexBin: fakeCodex(30) }).start({ sendPrompt, interrupt }).stop
  await vi.waitFor(() => expect(sendPrompt).toHaveBeenCalledTimes(1))
  expect(sendPrompt).toHaveBeenCalledWith(session, 'go', ['done', 'error'], expect.any(Number))
})

it('refuse de programmer la reprise d’une session qui travaille encore', async () => {
  setup(100)
  db.prepare("UPDATE agent_sessions SET state = 'working' WHERE id = ?").run(session)
  await call('credits:get', { refresh: true })
  await expect(call('schedule:armResume', { sessionId: session })).rejects.toThrow(/ne s’est pas arrêtée/)
})

it('accepte la reprise d’une session arrêtée en erreur', async () => {
  setup(100)
  db.prepare("UPDATE agent_sessions SET state = 'error' WHERE id = ?").run(session)
  await call('credits:get', { refresh: true })
  await expect(call('schedule:armResume', { sessionId: session })).resolves.toHaveLength(1)
})

// Session `id` sur `account` (null = compte par défaut), arrêtée sur la limite.
function insertSession(id: string, agent: string, account: string | null) {
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at, account) VALUES (?, ?, '/w', 'done', 1, 1, ?)").run(id, agent, account)
}
// Compte Codex dont le quota épuisé se renouvelle dans `hours` heures.
function codexAccount(account: string, hours: number) {
  mkdirSync(join(dir, account))
  writeFileSync(join(dir, account, 'hours'), String(hours))
}
const runAtOf = (items: ScheduledPrompt[], sessionId: string) => items.find((item) => item.sessionId === sessionId)!.runAt

it('programme la reprise Codex à l’heure du compte de la session', async () => {
  setup(100)
  const [a, b] = [crypto.randomUUID(), crypto.randomUUID()]
  codexAccount('compte-a', 2)
  codexAccount('compte-b', 3)
  insertSession(a, 'codex', 'compte-a')
  insertSession(b, 'codex', 'compte-b')
  await call('credits:get', { refresh: true })
  await call('schedule:armResume', { sessionId: session })
  await call('schedule:armResume', { sessionId: a })
  const items = await call<ScheduledPrompt[]>('schedule:armResume', { sessionId: b })
  expect(runAtOf(items, session)).toBeLessThan(Date.now() + HOUR_MS + RESUME_MARGIN_MS + 5_000)
  expect(runAtOf(items, a)).toBeGreaterThan(Date.now() + 2 * HOUR_MS - 5_000)
  expect(runAtOf(items, a)).toBeLessThan(Date.now() + 2 * HOUR_MS + RESUME_MARGIN_MS + 5_000)
  expect(runAtOf(items, b)).toBeGreaterThan(Date.now() + 3 * HOUR_MS - 5_000)
})

it('programme la reprise Claude à l’heure du compte de la session, compte par défaut compris', async () => {
  const automation = setup(30)
  const [byDefault, a, b, unmeasured] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
  insertSession(byDefault, 'claude-code', null)
  insertSession(a, 'claude-code', 'compte-a')
  insertSession(b, 'claude-code', 'compte-b')
  insertSession(unmeasured, 'claude-code', 'compte-c')
  const exhausted = (hours: number) => [{ usedPercent: 100, resetsAt: Date.now() + hours * HOUR_MS, windowMinutes: 300 }]
  automation.credits.reportClaude(exhausted(1))
  automation.credits.reportClaude(exhausted(2), 'compte-a')
  automation.credits.reportClaude(exhausted(3), 'compte-b')
  await call('schedule:armResume', { sessionId: byDefault })
  await call('schedule:armResume', { sessionId: a })
  const items = await call<ScheduledPrompt[]>('schedule:armResume', { sessionId: b })
  expect(runAtOf(items, byDefault)).toBeLessThan(Date.now() + HOUR_MS + RESUME_MARGIN_MS + 5_000)
  expect(runAtOf(items, a)).toBeGreaterThan(Date.now() + 2 * HOUR_MS - 5_000)
  expect(runAtOf(items, a)).toBeLessThan(Date.now() + 2 * HOUR_MS + RESUME_MARGIN_MS + 5_000)
  expect(runAtOf(items, b)).toBeGreaterThan(Date.now() + 3 * HOUR_MS - 5_000)
  await expect(call('schedule:armResume', { sessionId: unmeasured })).rejects.toThrow(/Quota inconnu pour le compte de cette session/)
})

it('signale un quota inconnu quand le compte Codex de la session ne répond pas', async () => {
  setup(100)
  const missing = crypto.randomUUID()
  insertSession(missing, 'codex', 'compte-absent')
  codexAccount('compte-absent', Number.NaN)
  await expect(call('schedule:armResume', { sessionId: missing })).rejects.toThrow(/Quota inconnu pour le compte de cette session/)
})

it('date la reprise de l’instant de la demande, pas de la fin de la lecture du quota', async () => {
  setup(100)
  codexAccount('lent', 2)
  writeFileSync(join(dir, 'lent', 'delay'), '300')
  insertSession(crypto.randomUUID(), 'codex', 'lent')
  const slow = (await db.prepare("SELECT id FROM agent_sessions WHERE account = 'lent'").get()) as { id: string }
  const before = Date.now()
  const items = await call<ScheduledPrompt[]>('schedule:armResume', { sessionId: slow.id })
  const item = items.find((i) => i.sessionId === slow.id)!
  expect(item.createdAt).toBeGreaterThanOrEqual(before)
  expect(item.createdAt).toBeLessThan(before + 200)
})

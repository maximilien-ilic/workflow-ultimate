import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { IpcMainInvokeEvent } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import type { IpcChannel } from '../../../shared/ipc'

type Invoke = (event: IpcMainInvokeEvent, raw: unknown) => Promise<unknown>
const handlers = new Map<IpcChannel, Invoke>()

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() }, app: {}, BrowserWindow: class {} }))
vi.mock('../shell/ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../shell/ipc')>()
  return {
    ...actual,
    handle: (channel: IpcChannel, fn: Parameters<typeof actual.validated>[1]) =>
      handlers.set(channel, actual.validated(channel, fn, () => true)),
  }
})
const { migrate } = await import('../shell/db')
const { migrations } = await import('../shell/migrations')
const { registerAgentQueue } = await import('./agent-queue-ipc')

const sender = { once: vi.fn(), send: vi.fn(), isDestroyed: () => false }
const event = { sender } as unknown as IpcMainInvokeEvent
const invoke = (channel: IpcChannel, raw: unknown) => handlers.get(channel)!(event, raw)
const writePrompt = vi.fn().mockResolvedValue(undefined)
const slotListeners: (() => void)[] = []
let sessionId: string
const state = { done: false }
const onNoteAccepted = vi.fn()

beforeEach(() => {
  handlers.clear()
  slotListeners.length = 0
  writePrompt.mockClear()
  onNoteAccepted.mockClear()
  sender.send.mockClear()
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true })
  migrate(db, migrations)
  sessionId = randomUUID()
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'codex', '/p', 'working', 1, 1)").run(sessionId)
  registerAgentQueue(db, {
    liveState: () => 'working', promptable: () => state.done, writePrompt,
    onSlotAvailable: (listener) => slotListeners.push(listener),
  }, onNoteAccepted)
})
it('refuse un envoi multiple dont le nombre confirmé ne correspond pas aux agents', async () => {
  await expect(invoke('agentQueue:sendMany', { sessionIds: [sessionId], expectedCount: 2, body: 'x' }))
    .rejects.toThrow(/confirmation/)
  await expect(invoke('agentQueue:sendMany', { sessionIds: [sessionId, sessionId], expectedCount: 2, body: 'x' }))
    .rejects.toThrow(/deux fois/)
  expect(writePrompt).not.toHaveBeenCalled()
})

it('envoie le prompt en file quand l’agent annonce qu’il a fini, et prévient les fenêtres', async () => {
  await invoke('agentQueue:list', {})
  state.done = false
  await expect(invoke('agentQueue:add', { sessionId, body: 'Suite' })).resolves.toMatchObject([{ body: 'Suite' }])
  expect(writePrompt).not.toHaveBeenCalled()
  state.done = true
  slotListeners.forEach((listener) => listener())
  await vi.waitFor(() => expect(writePrompt).toHaveBeenCalledExactlyOnceWith(sessionId, '\x1b[200~Suite\x1b[201~\r'))
  expect(sender.send).toHaveBeenCalledWith('orchestration:changed', { topic: 'agentQueue', error: undefined })
})

it('signale la note avant de l’envoyer : fermer l’onglet pendant l’attente ne doit pas perdre sa capture', async () => {
  state.done = true
  await invoke('agentQueue:sendMany', { sessionIds: [sessionId], expectedCount: 1, body: 'Note' })
  expect(onNoteAccepted).toHaveBeenCalledWith('Note')
  expect(onNoteAccepted.mock.invocationCallOrder[0]).toBeLessThan(writePrompt.mock.invocationCallOrder[0]!)
})

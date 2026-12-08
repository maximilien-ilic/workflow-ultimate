import { EventEmitter } from 'node:events'
import type { MenuItem, MenuItemConstructorOptions } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { speciesFor } from '../../../shared/agent-species'
import type { AgentSession } from '../../../shared/ipc'

const mocks = vi.hoisted(() => ({
  setImage: vi.fn(),
  showWindow: vi.fn(),
  send: vi.fn(),
  sound: vi.fn(() => true),
  notifications: vi.fn(),
  shown: vi.fn(),
  closed: vi.fn(),
  setSound: vi.fn(),
  menu: vi.fn<(items: MenuItemConstructorOptions[]) => void>(),
  handlers: new Map<string, (request: { terminalId: string | null }) => null>(),
  reloads: [] as (() => void)[],
  closes: [] as (() => void)[],
}))
vi.mock('electron', () => ({
  Tray: class extends EventEmitter {
    setImage = mocks.setImage
    setToolTip() {}
    setContextMenu() {}
    destroy() {}
  },
  Menu: { buildFromTemplate: mocks.menu },
  Notification: class extends EventEmitter {
    static isSupported = () => true
    constructor(options: unknown) {
      super()
      mocks.notifications(options, this)
    }
    show() {
      mocks.shown()
      this.emit('show')
    }
    close() {
      mocks.closed(this)
      this.emit('close')
    }
  },
  nativeImage: { createFromPath: (path: string) => ({ path, resize: () => path }) },
  app: { once: vi.fn() },
}))
vi.mock('./ipc', () => ({
  handle: (channel: string, handler: (request: { terminalId: string | null }) => null) => mocks.handlers.set(channel, handler),
}))
vi.mock('./single-instance', () => ({ showMainWindow: mocks.showWindow }))
vi.mock('./settings', () => ({ notificationSound: mocks.sound, setNotificationSound: mocks.setSound }))

const { registerAgentDesktop, presentReminder } = await import('./agent-desktop')
const publishNtfy = vi.fn(async () => {})
const session: AgentSession = {
  id: 'session',
  agent: 'claude-code',
  cwd: '/tmp/projet',
  terminalId: 'terminal',
  updatedAt: 0,
  state: 'waiting',
}
const window = (focused: boolean) =>
  ({
    isDestroyed: () => false,
    isFocused: () => focused,
    on: (_event: string, listener: () => void) => mocks.closes.push(listener),
    webContents: { send: mocks.send, isLoadingMainFrame: () => false, on: (_event: string, listener: () => void) => mocks.reloads.push(listener) },
  }) as never

beforeEach(() => {
  vi.clearAllMocks()
  mocks.reloads.length = 0
  mocks.closes.length = 0
  mocks.sound.mockReset().mockReturnValue(true)
  mocks.setSound.mockReset()
})
afterEach(() => {
  for (const [, notification] of mocks.notifications.mock.calls)
    (notification as EventEmitter).emit('close')
  vi.restoreAllMocks()
})

it('garde le badge tant qu’au moins une session attend, même si la fenêtre a le focus', () => {
  const change = registerAgentDesktop(window(true), publishNtfy)
  const second = { ...session, id: 'second' }
  change(session)
  change(second)
  change({ ...session, state: 'working' })
  expect(mocks.setImage).toHaveBeenCalledTimes(1)
  change({ ...second, state: 'done' })
  expect(mocks.setImage).toHaveBeenCalledTimes(2)
  expect(mocks.setImage.mock.calls[0]).not.toEqual(mocks.setImage.mock.calls[1])
  expect(mocks.notifications).not.toHaveBeenCalled()
  expect(publishNtfy).not.toHaveBeenCalled()
})

it('notifie les attentes et les fins en arrière-plan et sélectionne le terminal au clic', () => {
  const retain = vi.spyOn(Set.prototype, 'add')
  const release = vi.spyOn(Set.prototype, 'delete')
  const mainWindow = window(false)
  const change = registerAgentDesktop(mainWindow, publishNtfy)
  change({ ...session, state: 'working' })
  change(session)
  change({ ...session, state: 'done' })
  expect(mocks.notifications).toHaveBeenCalledTimes(2)
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({
    icon: expect.stringContaining(`${speciesFor(session.id).replace('é', 'e')}-claude`),
    title: '◐ Claude Code attend une réponse',
  })
  expect(mocks.send.mock.calls).toEqual([
    ['agents:desktop', { type: 'play-sound' }],
    ['agents:desktop', { type: 'play-sound' }],
  ])
  const dismissed = mocks.notifications.mock.calls[0]?.[1] as EventEmitter
  const notification = mocks.notifications.mock.calls[1]?.[1] as EventEmitter
  expect(retain).toHaveBeenCalledWith(dismissed)
  expect(retain).toHaveBeenCalledWith(notification)
  expect(release).not.toHaveBeenCalledWith(dismissed)
  expect(release).not.toHaveBeenCalledWith(notification)
  dismissed.emit('close')
  expect(release).toHaveBeenCalledWith(dismissed)
  expect(mocks.showWindow).not.toHaveBeenCalled()
  notification.emit('click')
  expect(release).toHaveBeenCalledWith(notification)
  expect(mocks.showWindow).toHaveBeenCalledWith(mainWindow)
  expect(mocks.send).toHaveBeenCalledWith('agents:desktop', { type: 'show-terminal', terminalId: 'terminal' })
})

it('notifie une erreur en arrière-plan, joue le son et sélectionne le terminal au clic', () => {
  const mainWindow = window(false)
  const change = registerAgentDesktop(mainWindow, publishNtfy)
  change({ ...session, state: 'error' })
  expect(mocks.notifications).toHaveBeenCalledTimes(1)
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({ title: '✕ Claude Code est en erreur' })
  expect(mocks.send).toHaveBeenCalledWith('agents:desktop', { type: 'play-sound' })
  ;(mocks.notifications.mock.calls[0]?.[1] as EventEmitter).emit('click')
  expect(mocks.send).toHaveBeenCalledWith('agents:desktop', { type: 'show-terminal', terminalId: 'terminal' })
})

it('ne notifie pas une erreur quand la fenêtre a le focus', () => {
  registerAgentDesktop(window(true), publishNtfy)({ ...session, state: 'error' })
  expect(mocks.notifications).not.toHaveBeenCalled()
})

it('publie les attentes et erreurs en arrière-plan via ntfy', () => {
  const change = registerAgentDesktop(window(false), publishNtfy)
  const failed = { ...session, state: 'error' } as const
  change(session)
  change({ ...session, state: 'done' })
  change(failed)
  expect(publishNtfy.mock.calls).toEqual([[session, 'waiting'], [failed, 'error']])
})

it('ferme les plus anciennes notifications si le bureau ne signale aucune fermeture', () => {
  const mainWindow = window(false)
  const change = registerAgentDesktop(mainWindow, publishNtfy)
  for (let i = 0; i < 65; i++) change({ ...session, terminalId: `terminal-${i}` })

  expect(mocks.shown).toHaveBeenCalledTimes(65)
  expect(mocks.closed.mock.calls).toEqual([[mocks.notifications.mock.calls[0]?.[1]]])
  const latest = mocks.notifications.mock.lastCall?.[1] as EventEmitter
  latest.emit('click')
  expect(mocks.showWindow).toHaveBeenCalledWith(mainWindow)
  expect(mocks.send).toHaveBeenCalledWith('agents:desktop', { type: 'show-terminal', terminalId: 'terminal-64' })
})

it('conserve la notification visuelle quand le son est coupé', () => {
  mocks.sound.mockReturnValue(false)
  registerAgentDesktop(window(false), publishNtfy)(session)
  expect(mocks.notifications).toHaveBeenCalledOnce()
  expect(mocks.send).not.toHaveBeenCalled()
})


it('affiche le tray et la notification même si le réglage sonore est illisible', () => {
  mocks.sound.mockImplementation(() => { throw new Error('EACCES') })
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const change = registerAgentDesktop(window(false), publishNtfy)
  change(session)
  expect(mocks.menu).toHaveBeenCalledOnce()
  expect(mocks.shown).toHaveBeenCalledOnce()
  expect(mocks.send).not.toHaveBeenCalled()
  expect(log).toHaveBeenCalled()
})

it('signale un refus d’écriture et remet le menu à sa dernière valeur effective', () => {
  mocks.setSound.mockImplementation(() => { throw new Error('EACCES') })
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
  registerAgentDesktop(window(false), publishNtfy)
  const checkbox = () => mocks.menu.mock.lastCall?.[0].find(({ type }) => type === 'checkbox')
  expect(checkbox()?.checked).toBe(true)
  checkbox()?.click?.({ checked: false } as MenuItem, undefined, {} as Electron.KeyboardEvent)
  expect(mocks.menu).toHaveBeenCalledTimes(2)
  expect(checkbox()?.checked).toBe(true)
  expect(log).toHaveBeenCalled()
})

const quest = 'terminal-quete'
const other = (id: string, state: AgentSession['state'] = 'done'): AgentSession =>
  ({ ...session, id, terminalId: `terminal-${id}`, cwd: `/tmp/${id}`, state })
const focusQuest = (terminalId: string | null) => mocks.handlers.get('shell:focusQuest')!({ terminalId })

it('en mode Focus, retient les fins des autres quêtes mais laisse passer celle de la quête, les attentes et les erreurs', () => {
  const change = registerAgentDesktop(window(false), publishNtfy)
  focusQuest(quest)
  change(other('a'))
  expect(mocks.notifications).not.toHaveBeenCalled()
  change({ ...session, terminalId: quest, state: 'done' })
  change(other('b', 'waiting'))
  change(other('c', 'error'))
  expect(mocks.notifications.mock.calls.map(([options]) => (options as { title: string }).title)).toEqual([
    '✓ Claude Code a terminé',
    '◐ Claude Code attend une réponse',
    '✕ Claude Code est en erreur',
  ])
})

it('livre en une seule notification les fins retenues à la sortie du mode Focus', () => {
  const change = registerAgentDesktop(window(false), publishNtfy)
  focusQuest(quest)
  change(other('a'))
  change(other('b'))
  change(other('b', 'working'))
  change(other('c'))
  focusQuest(null)
  expect(mocks.notifications).toHaveBeenCalledOnce()
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({ title: '✓ 2 agents ont terminé', body: 'a, c' })
  expect(mocks.send).toHaveBeenCalledTimes(1)
  ;(mocks.notifications.mock.calls[0]?.[1] as EventEmitter).emit('click')
  expect(mocks.send).toHaveBeenCalledWith('agents:desktop', { type: 'show-terminal', terminalId: 'terminal-a' })
  focusQuest(null)
  expect(mocks.notifications).toHaveBeenCalledOnce()
})

it('livre une fin retenue seule avec la notification habituelle', () => {
  const change = registerAgentDesktop(window(false), publishNtfy)
  focusQuest(quest)
  change(other('a'))
  focusQuest(null)
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({ title: '✓ Claude Code a terminé', body: 'a' })
})

it('ne retient rien quand la fenêtre a le focus et ne livre rien à une sortie sans fin retenue', () => {
  const change = registerAgentDesktop(window(true), publishNtfy)
  focusQuest(quest)
  change(other('a'))
  focusQuest(null)
  expect(mocks.notifications).not.toHaveBeenCalled()
})

it('quitte le mode Focus et livre les fins retenues quand le renderer se recharge', () => {
  const change = registerAgentDesktop(window(false), publishNtfy)
  focusQuest(quest)
  change(other('a'))
  mocks.reloads.forEach((reload) => reload())
  expect(mocks.notifications).toHaveBeenCalledOnce()
  change(other('b'))
  expect(mocks.notifications).toHaveBeenCalledTimes(2)
})

it('livre les fins retenues quand la fenêtre se ferme en mode Focus', () => {
  const change = registerAgentDesktop(window(false), publishNtfy)
  focusQuest(quest)
  change(other('a'))
  change(other('b'))
  expect(mocks.notifications).not.toHaveBeenCalled()
  mocks.closes.forEach((close) => close())
  expect(mocks.notifications).toHaveBeenCalledOnce()
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({ title: '✓ 2 agents ont terminé', body: 'a, b' })
})

it('ne retient pas une fin sans terminal, qui ferait disparaître la notification groupée', () => {
  const change = registerAgentDesktop(window(false), publishNtfy)
  focusQuest(quest)
  change({ ...other('a'), terminalId: null })
  change(other('b'))
  focusQuest(null)
  expect(mocks.notifications).toHaveBeenCalledOnce()
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({ title: '✓ Claude Code a terminé', body: 'b' })
})

it("présente les rappels : l'agent attendu s'ouvre au clic, les quêtes ramènent la fenêtre", () => {
  const target = window(false)
  presentReminder(target, { kind: 'waiting', session, minutes: 12 })
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({ title: expect.stringContaining('Claude Code') as string, body: 'projet · en attente depuis 12 min', silent: true })
  ;(mocks.notifications.mock.calls[0]?.[1] as EventEmitter).emit('click')
  expect(mocks.send).toHaveBeenCalledWith('agents:desktop', { type: 'show-terminal', terminalId: 'terminal' })

  presentReminder(target, { kind: 'stalled', quests: 2, minutes: 50 })
  expect(mocks.notifications.mock.calls[1]?.[0]).toMatchObject({ title: 'Rappel : rien n’avance', body: '2 quêtes en cours, sans avancée depuis 50 min.' })
  ;(mocks.notifications.mock.calls[1]?.[1] as EventEmitter).emit('click')
  expect(mocks.showWindow).toHaveBeenCalledWith(target)
  expect(mocks.shown).toHaveBeenCalledTimes(2)
})

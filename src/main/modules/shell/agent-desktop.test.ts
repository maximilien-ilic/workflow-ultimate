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
const projectName = vi.fn<(cwd: string) => Promise<string>>(async () => 'alpha')
const flush = () => new Promise<void>((resolve) => setImmediate(resolve))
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
  projectName.mockReset().mockResolvedValue('alpha')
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
  const change = registerAgentDesktop(window(true), publishNtfy, projectName)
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

it('notifie les attentes et les fins en arrière-plan et sélectionne le terminal au clic', async () => {
  const retain = vi.spyOn(Set.prototype, 'add')
  const release = vi.spyOn(Set.prototype, 'delete')
  const mainWindow = window(false)
  const change = registerAgentDesktop(mainWindow, publishNtfy, projectName)
  change({ ...session, state: 'working' })
  change(session)
  change({ ...session, state: 'done' })
  await flush()
  expect(mocks.notifications).toHaveBeenCalledTimes(2)
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({
    icon: expect.stringContaining(`${speciesFor(session.id).replace('é', 'e')}-claude`),
    title: '◐ Claude Code attend une réponse',
    body: 'alpha',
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

it('notifie une erreur en arrière-plan, joue le son et sélectionne le terminal au clic', async () => {
  const mainWindow = window(false)
  const change = registerAgentDesktop(mainWindow, publishNtfy, projectName)
  change({ ...session, state: 'error' })
  await flush()
  expect(mocks.notifications).toHaveBeenCalledTimes(1)
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({ title: '✕ Claude Code est en erreur' })
  expect(mocks.send).toHaveBeenCalledWith('agents:desktop', { type: 'play-sound' })
  ;(mocks.notifications.mock.calls[0]?.[1] as EventEmitter).emit('click')
  expect(mocks.send).toHaveBeenCalledWith('agents:desktop', { type: 'show-terminal', terminalId: 'terminal' })
})

it('ne notifie pas une erreur quand la fenêtre a le focus', () => {
  registerAgentDesktop(window(true), publishNtfy, projectName)({ ...session, state: 'error' })
  expect(mocks.notifications).not.toHaveBeenCalled()
})

it('publie les attentes et erreurs en arrière-plan via ntfy', () => {
  const change = registerAgentDesktop(window(false), publishNtfy, projectName)
  const failed = { ...session, state: 'error' } as const
  change(session)
  change({ ...session, state: 'done' })
  change(failed)
  expect(publishNtfy.mock.calls).toEqual([[session, 'waiting'], [failed, 'error']])
})

it('ferme les plus anciennes notifications si le bureau ne signale aucune fermeture', async () => {
  const mainWindow = window(false)
  const change = registerAgentDesktop(mainWindow, publishNtfy, projectName)
  for (let i = 0; i < 65; i++) change({ ...session, terminalId: `terminal-${i}` })
  await flush()
  expect(mocks.shown).toHaveBeenCalledTimes(65)
  expect(mocks.closed.mock.calls).toEqual([[mocks.notifications.mock.calls[0]?.[1]]])
  const latest = mocks.notifications.mock.lastCall?.[1] as EventEmitter
  latest.emit('click')
  expect(mocks.showWindow).toHaveBeenCalledWith(mainWindow)
  expect(mocks.send).toHaveBeenCalledWith('agents:desktop', { type: 'show-terminal', terminalId: 'terminal-64' })
})

it('conserve la notification visuelle quand le son est coupé', async () => {
  mocks.sound.mockReturnValue(false)
  registerAgentDesktop(window(false), publishNtfy, projectName)(session)
  await flush()
  expect(mocks.notifications).toHaveBeenCalledOnce()
  expect(mocks.send).not.toHaveBeenCalled()
})


it('affiche le tray et la notification même si le réglage sonore est illisible', async () => {
  mocks.sound.mockImplementation(() => { throw new Error('EACCES') })
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const change = registerAgentDesktop(window(false), publishNtfy, projectName)
  change(session)
  await flush()
  expect(mocks.menu).toHaveBeenCalledOnce()
  expect(mocks.shown).toHaveBeenCalledOnce()
  expect(mocks.send).not.toHaveBeenCalled()
  expect(log).toHaveBeenCalled()
})

it('signale un refus d’écriture et remet le menu à sa dernière valeur effective', () => {
  mocks.setSound.mockImplementation(() => { throw new Error('EACCES') })
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
  registerAgentDesktop(window(false), publishNtfy, projectName)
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
const nameFromFolder = () => projectName.mockImplementation(async (cwd) => cwd.split('/').at(-1)!)
const focusQuest = (terminalId: string | null) => mocks.handlers.get('shell:focusQuest')!({ terminalId })

it('en mode Focus, retient les fins des autres quêtes mais laisse passer celle de la quête, les attentes et les erreurs', async () => {
  const change = registerAgentDesktop(window(false), publishNtfy, projectName)
  focusQuest(quest)
  change(other('a'))
  expect(mocks.notifications).not.toHaveBeenCalled()
  change({ ...session, terminalId: quest, state: 'done' })
  change(other('b', 'waiting'))
  change(other('c', 'error'))
  await flush()
  expect(mocks.notifications.mock.calls.map(([options]) => (options as { title: string }).title)).toEqual([
    '✓ Claude Code a terminé',
    '◐ Claude Code attend une réponse',
    '✕ Claude Code est en erreur',
  ])
})

it('livre en une seule notification les fins retenues à la sortie du mode Focus', async () => {
  nameFromFolder()
  const change = registerAgentDesktop(window(false), publishNtfy, projectName)
  focusQuest(quest)
  change(other('a'))
  change(other('b'))
  change(other('b', 'working'))
  change(other('c'))
  await flush()
  focusQuest(null)
  expect(mocks.notifications).toHaveBeenCalledOnce()
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({
    title: '✓ 2 agents ont terminé',
    body: 'a, c',
    actions: [{ type: 'button', text: 'Ouvrir' }, { type: 'button', text: 'Répondre plus tard' }],
  })
  expect(mocks.send).toHaveBeenCalledTimes(1)
  const grouped = mocks.notifications.mock.calls[0]?.[1] as EventEmitter
  grouped.emit('action', { actionIndex: 1 })
  expect(mocks.closed).toHaveBeenCalledWith(grouped)
  expect(mocks.showWindow).not.toHaveBeenCalled()
  grouped.emit('action', { actionIndex: 0 })
  // Le premier volet a pu être fermé avant le clic : le renderer ouvre le premier encore présent du groupe.
  expect(mocks.send).toHaveBeenCalledWith('agents:desktop', {
    type: 'show-terminal', terminalId: 'terminal-a', fallbackIds: ['terminal-c'],
  })
  focusQuest(null)
  expect(mocks.notifications).toHaveBeenCalledOnce()
})

it('livre une fin retenue seule avec la notification habituelle', async () => {
  nameFromFolder()
  const change = registerAgentDesktop(window(false), publishNtfy, projectName)
  focusQuest(quest)
  change(other('a'))
  await flush()
  focusQuest(null)
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({ title: '✓ Claude Code a terminé', body: 'a' })
})

it('ne retient rien quand la fenêtre a le focus et ne livre rien à une sortie sans fin retenue', () => {
  const change = registerAgentDesktop(window(true), publishNtfy, projectName)
  focusQuest(quest)
  change(other('a'))
  focusQuest(null)
  expect(mocks.notifications).not.toHaveBeenCalled()
})

it('quitte le mode Focus et livre les fins retenues quand le renderer se recharge', async () => {
  const change = registerAgentDesktop(window(false), publishNtfy, projectName)
  focusQuest(quest)
  change(other('a'))
  mocks.reloads.forEach((reload) => reload())
  expect(mocks.notifications).toHaveBeenCalledOnce()
  change(other('b'))
  await flush()
  expect(mocks.notifications).toHaveBeenCalledTimes(2)
})

it('livre les fins retenues quand la fenêtre se ferme en mode Focus', () => {
  const change = registerAgentDesktop(window(false), publishNtfy, projectName)
  focusQuest(quest)
  change(other('a'))
  change(other('b'))
  expect(mocks.notifications).not.toHaveBeenCalled()
  mocks.closes.forEach((close) => close()) // sans attendre : la livraison est synchrone
  expect(mocks.notifications).toHaveBeenCalledOnce()
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({ title: '✓ 2 agents ont terminé', body: 'a, b' })
})

it('ne retient pas une fin sans terminal, qui ferait disparaître la notification groupée', async () => {
  nameFromFolder()
  const change = registerAgentDesktop(window(false), publishNtfy, projectName)
  focusQuest(quest)
  change({ ...other('a'), terminalId: null })
  change(other('b'))
  await flush()
  focusQuest(null)
  expect(mocks.notifications).toHaveBeenCalledOnce()
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({ title: '✓ Claude Code a terminé', body: 'b' })
})

it('nomme le dossier du worktree quand le projet est introuvable', async () => {
  projectName.mockRejectedValueOnce(new Error('pas un dépôt'))
  registerAgentDesktop(window(false), publishNtfy, projectName)({ ...session, cwd: '/tmp/alpha-wt-export' })
  await flush()
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({ body: 'alpha-wt-export' })
})

it('propose « Ouvrir » et « Répondre plus tard » : Ouvrir affiche le terminal, Répondre plus tard ferme sans l’ouvrir', async () => {
  const mainWindow = window(false)
  const change = registerAgentDesktop(mainWindow, publishNtfy, projectName)
  change(session)
  change({ ...session, state: 'done' })
  await flush()
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({
    actions: [{ type: 'button', text: 'Ouvrir' }, { type: 'button', text: 'Répondre plus tard' }],
  })
  const later = mocks.notifications.mock.calls[0]?.[1] as EventEmitter
  later.emit('action', { actionIndex: 1 })
  expect(mocks.closed).toHaveBeenCalledWith(later)
  expect(mocks.showWindow).not.toHaveBeenCalled()
  const open = mocks.notifications.mock.calls[1]?.[1] as EventEmitter
  open.emit('action', { actionIndex: 0 })
  expect(mocks.showWindow).toHaveBeenCalledWith(mainWindow)
  expect(mocks.send).toHaveBeenCalledWith('agents:desktop', { type: 'show-terminal', terminalId: 'terminal' })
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

// Fenêtre dont le focus et l'existence changent pendant la résolution du nom de projet.
const changingWindow = () => {
  const state = { focused: false, destroyed: false }
  const mainWindow = {
    isDestroyed: () => state.destroyed,
    isFocused: () => state.focused,
    on: () => {},
    webContents: { send: mocks.send, isLoadingMainFrame: () => false, on: () => {} },
  } as never
  return { state, mainWindow }
}
const pendingProject = () => {
  let resolve!: (name: string) => void
  projectName.mockReturnValueOnce(new Promise<string>((done) => { resolve = done }))
  return resolve
}

it('ne notifie pas, sans son, si la fenêtre a pris le focus pendant la résolution du nom de projet', async () => {
  const { state, mainWindow } = changingWindow()
  const resolve = pendingProject()
  registerAgentDesktop(mainWindow, publishNtfy, projectName)(session)
  state.focused = true
  resolve('alpha')
  await flush()
  expect(mocks.notifications).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
})

it('ne notifie pas si la fenêtre a été détruite pendant la résolution du nom de projet', async () => {
  const { state, mainWindow } = changingWindow()
  const resolve = pendingProject()
  registerAgentDesktop(mainWindow, publishNtfy, projectName)({ ...session, state: 'error' })
  state.destroyed = true
  resolve('alpha')
  await flush()
  expect(mocks.notifications).not.toHaveBeenCalled()
})

it('notifie avec le nom du projet et ouvre le bon terminal si la fenêtre reste en arrière-plan', async () => {
  const { mainWindow } = changingWindow()
  const resolve = pendingProject()
  registerAgentDesktop(mainWindow, publishNtfy, projectName)(session)
  expect(mocks.notifications).not.toHaveBeenCalled()
  resolve('alpha')
  await flush()
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({ title: '◐ Claude Code attend une réponse', body: 'alpha' })
  ;(mocks.notifications.mock.calls[0]?.[1] as EventEmitter).emit('click')
  expect(mocks.showWindow).toHaveBeenCalledWith(mainWindow)
  expect(mocks.send).toHaveBeenCalledWith('agents:desktop', { type: 'show-terminal', terminalId: 'terminal' })
})

it('dédoublonne les projets de la notification groupée en indiquant leur nombre', async () => {
  projectName.mockImplementation(async (cwd) => (cwd.endsWith('/c') ? 'beta' : 'alpha'))
  const projectIdentity = async (cwd: string) => cwd.endsWith('/c')
    ? { id: 'beta-repo', name: 'beta', path: '/clients/beta' }
    : { id: 'alpha-repo', name: 'alpha', path: '/clients/alpha' }
  const change = registerAgentDesktop(window(false), publishNtfy, projectName, projectIdentity)
  focusQuest(quest)
  change(other('a'))
  change(other('b'))
  change(other('c'))
  await flush()
  focusQuest(null)
  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({ title: '✓ 3 agents ont terminé', body: 'alpha (2), beta' })
})

it('sépare les dépôts homonymes tout en regroupant leurs worktrees par identité', async () => {
  const project = (id: string, path: string) => ({ id, name: 'alpha', path })
  projectName.mockImplementation(async () => 'alpha')
  const projectIdentity = async (cwd: string) => {
    if (cwd.endsWith('/a') || cwd.endsWith('/b'))
      return project('/home/private/clients/alpha/.git', '/home/private/clients/alpha')
    return project('/home/private/perso/alpha/.git', '/home/private/perso/alpha')
  }
  const change = registerAgentDesktop(window(false), publishNtfy, projectName, projectIdentity)
  focusQuest(quest)
  change(other('a'))
  change(other('b'))
  change(other('c'))
  await flush()
  focusQuest(null)

  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({
    title: '✓ 3 agents ont terminé',
    body: 'alpha (clients/alpha) (2), alpha (perso/alpha)',
  })
})

it('garde séparés les dossiers homonymes si la résolution de l’identité échoue', async () => {
  projectName.mockResolvedValue('alpha')
  const projectIdentity = async () => { throw new Error('dépôt inconnu') }
  const change = registerAgentDesktop(window(false), publishNtfy, projectName, projectIdentity)
  focusQuest(quest)
  change({ ...other('a'), cwd: '/home/private/clients/alpha' })
  change({ ...other('b'), cwd: '/home/private/perso/alpha' })
  await flush()
  focusQuest(null)

  expect(mocks.notifications.mock.calls[0]?.[0]).toMatchObject({
    title: '✓ 2 agents ont terminé',
    body: 'alpha (clients/alpha), alpha (perso/alpha)',
  })
})

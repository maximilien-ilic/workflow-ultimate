import { EventEmitter } from 'node:events'
import { app, BrowserWindow } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { showQuickLaunch } from './quick-launch'
import { parseAction, registerSingleInstance } from './single-instance'

vi.mock('electron', () => ({
  app: Object.assign(new EventEmitter(), { requestSingleInstanceLock: () => true }),
  BrowserWindow: { getAllWindows: vi.fn() },
}))
vi.mock('./quick-launch', () => ({ isQuickLaunchWindow: () => false, showQuickLaunch: vi.fn() }))

describe('parseAction', () => {
  it.each([
    [['--action', 'window.show'], 'window.show'],
    [['--action=window.show'], 'window.show'],
    [['--inspect=0', '/tmp/app/main.js', '--action', 'a-1.2', '--original-process-start-time=1'], 'a-1.2'],
  ])('lit une action au milieu des arguments de lancement (%j)', (args, action) => {
    expect(parseAction(['/opt/Workflow Ultimate/workflow-ultimate', ...args])).toBe(action)
  })

  it.each([
    [[]],
    [['--action']],
    [['--action=']],
    [['--action', '--enable-logging']],
    [['--action', 'Window.Show']],
    [['--action=window.show;echo']],
    [['--action=window.show\n']],
    [['--other-action=window.show']],
    [['--', '--action', 'window.show']],
  ])('ignore les arguments sans action valide (%j)', (args) => {
    expect(parseAction(['/usr/bin/electron', ...args])).toBeNull()
  })
})

it('exécute le lancement rapide reçu avant la création de la fenêtre principale', async () => {
  const window = {} as BrowserWindow
  vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([])
  expect(registerSingleInstance()).toBe(true)

  app.emit('second-instance', {}, [], '/projet', { action: 'agents.quick-launch' })
  expect(showQuickLaunch).not.toHaveBeenCalled()

  vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([window])
  app.emit('browser-window-created', {}, window)
  await Promise.resolve()

  expect(showQuickLaunch).toHaveBeenCalledExactlyOnceWith(window)

  vi.mocked(showQuickLaunch).mockClear()
  app.emit('second-instance', {}, [], '/projet', { action: 'agents.quick-launch' })
  expect(showQuickLaunch).toHaveBeenCalledExactlyOnceWith(window)
})

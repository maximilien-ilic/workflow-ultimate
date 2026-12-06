import { mkdirSync, mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { installAppImageDesktop } from './appimage-desktop'

const builderConfig = readFileSync('electron-builder.yml', 'utf8')
const expectedActions = [
  ['NewAgent', 'Nouvel agent', 'agents.quick-launch'],
  ['Overview', "Vue d'ensemble", 'agents.overview'],
] as const

describe('actions du lanceur .desktop', () => {
  it('liste les actions dans l’entrée du lanceur', () => {
    expect(builderConfig).toMatch(/Actions: Show;NewAgent;Overview;/)
  })

  it.each(expectedActions)('%s appelle l’instance unique avec --action', (key, name, action) => {
    expect(builderConfig).toContain(`      ${key}:\n        Name: ${name}\n        Exec: workflow-ultimate --action ${action}\n`)
  })
})

it('enregistre les actions avec le chemin de l’AppImage autonome', () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-desktop-'))
  const root = realpathSync(directory.path)
  const appDir = join(root, 'AppDir')
  const appImage = join(root, 'Workflow Ultimate.AppImage')
  const data = join(root, 'data')
  const desktop = 'io.github.maximilien-ilic.workflow-ultimate.desktop'
  mkdirSync(appDir)
  writeFileSync(appImage, '', { mode: 0o700 })
  writeFileSync(join(appDir, 'workflow-ultimate.png'), 'icône')
  writeFileSync(join(appDir, desktop), `[Desktop Entry]
Exec=AppRun %U
Icon=workflow-ultimate
[Desktop Action NewAgent]
Exec=AppRun --action agents.quick-launch
[Desktop Action Overview]
Exec=AppRun --action agents.overview
`)
  const launcher = installAppImageDesktop({ APPDIR: appDir, APPIMAGE: appImage, XDG_DATA_HOME: data })
  expect(launcher).toBe(join(data, 'applications', desktop))
  expect(readFileSync(launcher, 'utf8')).toBe(`[Desktop Entry]
Exec="${appImage}" %U
Icon=${join(data, 'workflow-ultimate', 'workflow-ultimate.png')}
[Desktop Action NewAgent]
Exec="${appImage}" --action agents.quick-launch
[Desktop Action Overview]
Exec="${appImage}" --action agents.overview
`)
  expect(readFileSync(join(data, 'workflow-ultimate', 'workflow-ultimate.png'), 'utf8')).toBe('icône')
})

import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings } from '../../../shared/layout-defaults'
import { ipcRequestSchemas } from '../../../shared/ipc'
import { defaultReminders } from '../../../shared/reminders'
import { ntfySettingsSchema, settingsSchema } from '../../../shared/settings'
import { builtInThemes, defaultThemeId } from '../../../shared/theme-settings'
import { readDisabledHooks, readSettings, registerSettings, writeSettings } from './settings'

const handlers = vi.hoisted(() => new Map<string, (request: unknown) => unknown>())
vi.mock('electron', () => ({ app: { once: vi.fn() } }))
vi.mock('./ipc', () => ({ handle: (channel: string, handler: never) => handlers.set(channel, handler) }))

describe('settings', () => {
  let directory: string
  let file: string

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'wu-settings-'))
    file = join(directory, 'settings.json')
  })

  afterEach(() => rmSync(directory, { recursive: true, force: true }))

  it('rejette les réglages IPC inconnus, les types invalides et les largeurs hors limites', () => {
    expect(settingsSchema.safeParse({ ...defaultSettings, unrelated: true }).success).toBe(false)
    for (const width of [-1, 10000, 220.5, '240']) {
      const layout = { ...defaultSettings.layout, left: { width, visible: true } }
      expect(settingsSchema.safeParse({ layout }).success).toBe(false)
    }
  })

  it('remplace une largeur invalide sans perdre les autres réglages', () => {
    const right = { width: 320, visible: false }
    writeFileSync(file, JSON.stringify({ layout: { left: { width: 10000, visible: false }, right } }))
    expect(readSettings(file)).toEqual({
      ...defaultSettings,
      layout: { left: { width: defaultSettings.layout.left.width, visible: false }, right },
    })
  })

  it('conserve les raccourcis compatibles quand le profil utilisait le raccourci de la palette', () => {
    const compatible = { 'shell.toggle-right': 'Ctrl+Shift+R' }
    const keybindings = { 'shell.toggle-left': 'Ctrl+Shift+P', ...compatible }
    writeFileSync(file, JSON.stringify({ ...defaultSettings, keybindings }))

    expect(readSettings(file).keybindings).toEqual(compatible)
    expect(settingsSchema.safeParse({ ...defaultSettings, keybindings }).success).toBe(false)
  })

  it('écarte aussi les raccourcis en conflit avec les valeurs par défaut restaurées', () => {
    const compatible = { 'projects.switch': 'Ctrl+Shift+R' }
    const keybindings = {
      'shell.toggle-left': 'Ctrl+Shift+P',
      'shell.toggle-right': 'Ctrl+Shift+B',
      ...compatible,
    }
    writeFileSync(file, JSON.stringify({ ...defaultSettings, keybindings }))

    expect(readSettings(file).keybindings).toEqual(compatible)
  })

  it('restaure les valeurs par défaut pour un fichier absent ou invalide', () => {
    expect(readSettings(file)).toEqual(defaultSettings)
    writeFileSync(file, '{')
    expect(readSettings(file)).toEqual(defaultSettings)
  })

  it('ignore les préférences d’apparence invalides individuellement dans le profil et sur IPC', () => {
    const appearance = {
      background: 'brume', terminalOpacity: 1, panelOpacity: 84,
      liveBackground: 'false', snow: 'always', obsolete: true,
      effect: 'lasers', effectIntensity: 40,
    }
    const settings = { ...defaultSettings, appearance, orcaImport: { seen: true } }
    const valid = { background: 'brume', panelOpacity: 84, snow: 'always', effectIntensity: 40 }
    writeFileSync(file, JSON.stringify(settings))
    expect(readSettings(file)).toEqual({ ...settings, appearance: valid })
    expect(settingsSchema.parse(settings).appearance).toEqual(valid)
    expect(settingsSchema.parse({ ...settings, appearance: false }).appearance).toBeUndefined()
  })

  it('accepte la densité et les ligatures, et écarte leurs valeurs invalides une à une', () => {
    const valid = { density: 'comfortable', ligatures: true, panelOpacity: 84 }
    const settings = { ...defaultSettings, appearance: valid }
    writeFileSync(file, JSON.stringify(settings))
    expect(readSettings(file)).toEqual(settings)
    expect(settingsSchema.parse(settings).appearance).toEqual(valid)
    const invalid = { ...settings, appearance: { ...valid, density: 'dense', ligatures: 'oui' } }
    expect(settingsSchema.parse(invalid).appearance).toEqual({ panelOpacity: 84 })
  })

  it('conserve les thèmes validés dans le même fichier de réglages', () => {
    const theme = { active: 'ville-de-nuit', custom: [] }
    writeFileSync(file, JSON.stringify({ ...defaultSettings, theme }))
    expect(settingsSchema.parse({ ...defaultSettings, theme }).theme).toEqual(theme)
    expect(readSettings(file).theme).toEqual(theme)
  })

  it('ignore un thème de profil invalide sans perdre la disposition et les autres réglages', () => {
    const layout = { ...defaultSettings.layout, right: { visible: false, width: 365 } }
    const keybindings = { 'shell.toggle-left': 'Ctrl+Shift+R' }
    const theme = { active: 'identifiant-inconnu', custom: [] }
    const settings = { layout, keybindings, orcaImport: { seen: true } }
    writeFileSync(file, JSON.stringify({ ...settings, theme, notificationSound: false }))
    expect(readSettings(file)).toEqual({
      ...settings, notificationSound: false, theme: { active: defaultThemeId, custom: [] },
    })
    expect(settingsSchema.safeParse({ ...settings, theme }).success).toBe(false)
  })

  it('récupère les thèmes valides avec les tokens du mode correspondant', () => {
    const [day, night] = builtInThemes
    const clair = { ...day, id: 'clair-personnel', colors: { ...day.colors, accent: '#913122' } }
    const sombre = { ...night, id: 'sombre-personnel', colors: { ...night.colors, fg: '#ffeeff' } }
    const withoutPanel = Object.fromEntries(Object.entries(sombre.colors).filter(([token]) => token !== 'panel'))
    const invalide = { ...day, id: 'couleur-invalide', colors: { ...day.colors, fg: 'rouge' } }
    const theme = {
      active: invalide.id,
      custom: [clair, invalide, { ...sombre, colors: { ...withoutPanel, obsolete: '#ffffff' } }],
    }

    writeFileSync(file, JSON.stringify({ ...defaultSettings, theme }))
    expect(readSettings(file).theme).toEqual({ active: defaultThemeId, custom: [clair, sombre] })
    expect(settingsSchema.safeParse({ ...defaultSettings, theme }).success).toBe(false)
  })

  it('retire un habillage inconnu d’un thème enregistré sans perdre le thème', () => {
    const custom = { ...builtInThemes[1], id: 'personnel', effect: 'rain' as const }
    const theme = { active: custom.id, custom: [{ ...custom, skin: 'inconnu', radius: '14px' }] }
    writeFileSync(file, JSON.stringify({ ...defaultSettings, theme }))
    expect(readSettings(file).theme).toEqual({ active: custom.id, custom: [custom] })
  })

  it('conserve le premier thème valide pour un identifiant répété', () => {
    const [day, night] = builtInThemes
    const custom = { ...night, id: 'personnel' }
    const theme = { active: custom.id, custom: [custom, { ...day, id: custom.id }, day] }
    writeFileSync(file, JSON.stringify({ ...defaultSettings, theme }))
    expect(readSettings(file).theme).toEqual({ active: custom.id, custom: [custom] })
    expect(settingsSchema.safeParse({ ...defaultSettings, theme }).success).toBe(false)
  })

  it('conserve le choix de couper le son sans modifier le contrat IPC', () => {
    writeSettings(file, { ...defaultSettings, notificationSound: false })
    expect(readSettings(file)).toEqual({ ...defaultSettings, notificationSound: false })
    expect(settingsSchema.safeParse(readSettings(file)).success).toBe(false)
  })

  it('lit les rappels réglés, et les valeurs par défaut sinon ou si elles sont invalides', () => {
    writeFileSync(file, JSON.stringify({ layout: defaultSettings.layout }))
    expect(readSettings(file).reminders).toBeUndefined()
    writeFileSync(file, JSON.stringify({ layout: defaultSettings.layout, reminders: { enabled: false, stallMinutes: 30, waitingMinutes: 5 } }))
    expect(readSettings(file).reminders).toEqual({ enabled: false, stallMinutes: 30, waitingMinutes: 5 })
    writeFileSync(file, JSON.stringify({ layout: defaultSettings.layout, reminders: { enabled: true, stallMinutes: 0, waitingMinutes: 5 } }))
    expect(readSettings(file).reminders).toBeUndefined()
  })

  it('settings:getReminders renvoie les valeurs par défaut puis celles enregistrées', () => {
    vi.stubEnv('XDG_CONFIG_HOME', directory)
    try {
      registerSettings()
      expect(handlers.get('settings:getReminders')?.({})).toEqual(defaultReminders)
      const reminders = { enabled: false, stallMinutes: 90, waitingMinutes: 3 }
      expect(handlers.get('settings:setReminders')?.(reminders)).toBeNull()
      expect(handlers.get('settings:getReminders')?.({})).toEqual(reminders)
      expect(ipcRequestSchemas['settings:setReminders'].safeParse({ ...reminders, waitingMinutes: 0 }).success).toBe(false)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('lit un settings.json sans champ ntfy comme une alerte désactivée', () => {
    writeFileSync(file, JSON.stringify({ layout: defaultSettings.layout }))
    expect(readSettings(file).ntfy).toBeUndefined()
  })

  it('settings:getNtfy ne renvoie jamais le jeton', () => {
    vi.stubEnv('XDG_CONFIG_HOME', directory)
    try {
      registerSettings()
      const url = 'https://ntfy.example/sujet'
      handlers.get('settings:setNtfy')?.({ url, token: 'jeton-secret' })
      const saved = handlers.get('settings:getNtfy')?.({})
      expect(saved).toEqual({ url, hasToken: true })
      expect(JSON.stringify(saved)).not.toContain('jeton-secret')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('settings:setNtfy invalide les alertes seulement quand la destination change', () => {
    vi.stubEnv('XDG_CONFIG_HOME', directory)
    try {
      const changed = vi.fn()
      registerSettings(changed)
      const save = handlers.get('settings:setNtfy')!
      const url = 'http://127.0.0.1/sujet'
      save({ url, token: 'jeton' })
      expect(changed).toHaveBeenCalledOnce()
      save({ url })
      expect(changed).toHaveBeenCalledOnce()
      save({ url, clearToken: true })
      expect(changed).toHaveBeenCalledTimes(2)
      save(null)
      expect(changed).toHaveBeenCalledTimes(3)
      save(null)
      expect(changed).toHaveBeenCalledTimes(3)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('remplace le fichier et ne laisse pas de fichier temporaire', () => {
    writeSettings(file, defaultSettings)
    const next = {
      ...defaultSettings,
      layout: { ...defaultSettings.layout, left: { width: 325, visible: false } },
    }
    writeSettings(file, next)
    expect(readSettings(file)).toEqual(next)
    expect(readdirSync(directory)).toEqual(['settings.json'])
  })
})

describe('raccourcis persistés', () => {
  it('accepte un ancien fichier de disposition sans raccourcis', () => {
    expect(settingsSchema.parse({ layout: defaultSettings.layout }).keybindings).toEqual({})
  })

  it('refuse les collisions avec la palette et les raccourcis par défaut', () => {
    for (const keybinding of ['Ctrl+Shift+P', 'Ctrl+Alt+Shift+B', 'ctrl+j']) {
      const payload = { ...defaultSettings, keybindings: { 'shell.toggle-left': keybinding } }
      expect(settingsSchema.safeParse(payload).success).toBe(false)
    }
    const keybindings = { 'shell.toggle-left': 'Ctrl+J', 'shell.toggle-right': 'Ctrl+B' }
    expect(settingsSchema.parse({ ...defaultSettings, keybindings }).keybindings).toEqual(keybindings)
  })
})

it.each([
  ['https://ntfy.example/sujet', true],
  ['http://127.0.0.2/sujet', true],
  ['http://[::1]/sujet', true],
  ['http://localhost/sujet', true],
  ['http://localhost.example/sujet', false],
  ['http://192.168.1.1/sujet', false],
  ['file:///sujet', false],
  ['https://identifiant:secret@ntfy.example/sujet', false],
  ['https://ntfy.example/sujet?token=secret', false],
])('valide le sujet ntfy %s', (url, accepted) => {
  expect(ntfySettingsSchema.safeParse({ url }).success).toBe(accepted)
})

describe('hooks par projet', () => {
  const projectId = '3b241101-e2bb-4255-8caf-4136c566a962'
  const otherId = '019a0000-0000-7000-8000-000000000001'
  let directory: string

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'wu-hooks-'))
    vi.stubEnv('XDG_CONFIG_HOME', directory)
    registerSettings()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(directory, { recursive: true, force: true })
  })
  const set = (hook: string, enabled: boolean) => handlers.get('settings:setHook')!({ projectId, hook, enabled })

  it('active tous les hooks par défaut, puis désactive et réactive par projet', () => {
    expect(handlers.get('settings:getHooks')!({ projectId })).toEqual([])
    expect(set('Stop', false)).toEqual(['Stop'])
    expect(set('notify', false)).toEqual(['Stop', 'notify'])
    expect(set('Stop', false)).toEqual(['notify', 'Stop'])
    expect(set('Stop', true)).toEqual(['notify'])
    expect(readDisabledHooks(projectId)).toEqual(['notify'])
    expect(readDisabledHooks(otherId)).toEqual([])
  })

  it('refuse un hook ou un projet inconnu et ignore une liste enregistrée invalide', () => {
    const schema = ipcRequestSchemas['settings:setHook']
    expect(schema.safeParse({ projectId, hook: 'Inconnu', enabled: false }).success).toBe(false)
    expect(schema.safeParse({ projectId: 'x', hook: 'Stop', enabled: false }).success).toBe(false)
    const file = join(directory, 'settings.json')
    writeFileSync(file, JSON.stringify({ ...defaultSettings, disabledHooks: { [projectId]: ['Inconnu'] } }))
    expect(readSettings(file).disabledHooks).toEqual({ [projectId]: [] })
  })
})

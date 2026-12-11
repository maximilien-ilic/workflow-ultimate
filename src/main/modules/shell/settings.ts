import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import type { AgentHookId } from '../../../shared/agent-hooks'
import type { Appearance } from '../../../shared/appearance-settings'
import { defaultSettings } from '../../../shared/layout-defaults'
import { defaultReminders, type RemindersSettings } from '../../../shared/reminders'
import { emptyModelRouting, mergeModelRouting, type ModelRouting, type ModelRoutingPatch } from '../../../shared/routing-settings'
import {
  DEFAULT_AGENT_CONCURRENCY, decodeSettings, noAgentAccounts, type AgentAccounts, type NtfySettings, type Settings, type StoredSettings,
} from '../../../shared/settings'
import { handle } from './ipc'
import { appDirectory } from './paths'

export function readSettings(file: string): StoredSettings {
  try {
    return decodeSettings(JSON.parse(readFileSync(file, 'utf8')))
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') {
      return defaultSettings
    }
    throw error
  }
}

export function writeSettings(file: string, settings: StoredSettings): void {
  writeAtomicJson(file, settings)
}

export function writeAtomicJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
    renameSync(temporary, file)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}

const settingsFile = () => join(appDirectory('config'), 'settings.json')

export function readAppSettings(): Settings {
  const { layout, keybindings, orcaImport, theme, appearance } = readSettings(settingsFile())
  return { layout, keybindings, orcaImport, theme, appearance }
}

export function readNtfySettings(): NtfySettings | undefined {
  return readSettings(settingsFile()).ntfy
}

export function readReminders(): RemindersSettings {
  return readSettings(settingsFile()).reminders ?? defaultReminders
}

export function readDisabledHooks(projectId: string): AgentHookId[] {
  return readSettings(settingsFile()).disabledHooks?.[projectId] ?? []
}

function setHook({ projectId, hook, enabled }: { projectId: string; hook: AgentHookId; enabled: boolean }): AgentHookId[] {
  const file = settingsFile()
  const saved = readSettings(file)
  const others = (saved.disabledHooks?.[projectId] ?? []).filter((id) => id !== hook)
  const disabled = enabled ? others : [...others, hook]
  writeSettings(file, { ...saved, disabledHooks: { ...saved.disabledHooks, [projectId]: disabled } })
  return disabled
}

export function readAgentAccounts(): AgentAccounts {
  return readSettings(settingsFile()).agentAccounts ?? noAgentAccounts
}

// Lecture et écriture synchrones : deux ajouts successifs ne s'écrasent pas.
export function updateAgentAccounts(change: (accounts: AgentAccounts) => AgentAccounts): AgentAccounts {
  const file = settingsFile()
  const saved = readSettings(file)
  const agentAccounts = change(saved.agentAccounts ?? noAgentAccounts)
  writeSettings(file, { ...saved, agentAccounts })
  return agentAccounts
}

export function notificationSound(): boolean {
  return readSettings(settingsFile()).notificationSound ?? true
}

export function setNotificationSound(enabled: boolean): void {
  const file = settingsFile()
  writeSettings(file, { ...readSettings(file), notificationSound: enabled })
}

export function readAgentConcurrency(): number {
  return readSettings(settingsFile()).maxConcurrentAgents ?? DEFAULT_AGENT_CONCURRENCY
}

export function saveAgentConcurrency(max: number): void {
  const file = settingsFile()
  writeSettings(file, { ...readSettings(file), maxConcurrentAgents: max })
}

export function readModelRouting(): ModelRouting {
  return readSettings(settingsFile()).modelRouting ?? emptyModelRouting
}

export function saveModelRouting(modelRouting: ModelRouting): void {
  const file = settingsFile()
  writeSettings(file, { ...readSettings(file), modelRouting })
}

// Lecture et écriture sont synchrones : deux modifications de champs distincts ne s'écrasent pas.
export function patchModelRouting(patch: ModelRoutingPatch): ModelRouting {
  const file = settingsFile()
  const settings = readSettings(file)
  const modelRouting = mergeModelRouting(settings.modelRouting ?? emptyModelRouting, patch)
  writeSettings(file, { ...settings, modelRouting })
  return modelRouting
}

// `undefined` garde le dossier enregistré, `null` le retire (retour au dossier par défaut).
export function saveOrcaImport(workspaces?: string | null): void {
  const settings = readSettings(settingsFile())
  writeSettings(settingsFile(), {
    ...settings,
    orcaImport: { seen: true, workspaces: workspaces === undefined ? settings.orcaImport?.workspaces : workspaces ?? undefined },
  })
}

const sliderSaveDelayMs = 250
const sliderFields = new Set<string>(['panelOpacity', 'terminalOpacity', 'effectIntensity'] satisfies (keyof Appearance)[])

function saveSettings({ layout, keybindings, theme, appearance }: Settings): null {
  // L'import Orca peut avoir mis à jour son dossier depuis le dernier chargement du renderer.
  const file = settingsFile()
  const saved = readSettings(file)
  writeSettings(file, {
    ...saved, layout, keybindings, ...(theme && { theme }),
    ...(appearance && { appearance: { ...saved.appearance, ...appearance } }),
  })
  return null
}

function createSettingsBatch(settings: Settings) {
  let write!: (settings: Settings) => void
  const result = new Promise<null>((resolve, reject) => {
    write = (next) => {
      try {
        resolve(saveSettings(next))
      } catch (error) {
        reject(error)
      }
    }
  })
  return { settings, result, write }
}

export function registerSettings(onNtfyChange: () => void = () => {}): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: ReturnType<typeof createSettingsBatch> | undefined

  function flush() {
    clearTimeout(timer)
    const batch = pending
    pending = undefined
    batch?.write(batch.settings)
  }

  handle('settings:getNtfy', () => {
    const ntfy = readNtfySettings()
    return ntfy ? { url: ntfy.url, hasToken: Boolean(ntfy.token) } : null
  })
  handle('settings:setNtfy', (next) => {
    const file = settingsFile()
    const saved = readSettings(file)
    const previous = saved.ntfy?.url === next?.url ? saved.ntfy?.token : undefined
    const ntfy = next ? { url: next.url, token: next.token ?? (next.clearToken ? undefined : previous) } : undefined
    writeSettings(file, { ...saved, ntfy })
    if (saved.ntfy?.url !== ntfy?.url || saved.ntfy?.token !== ntfy?.token) onNtfyChange()
    return null
  })

  handle('settings:getHooks', ({ projectId }) => readDisabledHooks(projectId))
  handle('settings:setHook', setHook)

  handle('settings:getReminders', readReminders)
  handle('settings:setReminders', (reminders) => {
    const file = settingsFile()
    writeSettings(file, { ...readSettings(file), reminders })
    return null
  })

  app.once('will-quit', flush)
  handle('settings:get', () => {
    flush()
    return readAppSettings()
  })
  handle('settings:set', (settings) => {
    const fields = Object.keys(settings.appearance ?? {})
    const slidersOnly = fields.length > 0 && fields.every((field) => sliderFields.has(field))
    if (!pending && !slidersOnly) return saveSettings(settings)

    const batch = pending ?? createSettingsBatch(settings)
    batch.settings = {
      ...settings,
      theme: settings.theme ?? batch.settings.theme,
      appearance: { ...batch.settings.appearance, ...settings.appearance },
    }
    pending = batch
    if (slidersOnly) {
      clearTimeout(timer)
      timer = setTimeout(flush, sliderSaveDelayMs)
    } else {
      flush()
    }
    return batch.result
  })
}

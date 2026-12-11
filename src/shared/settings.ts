import { z } from 'zod'
import { agentHookId, type AgentHookId } from './agent-hooks'
import { appearanceSchema } from './appearance-settings'
import { normalizeKeybinding, paletteKeybinding, panelCommandBindings } from './keybindings'
import { decodeStoredTheme, themeSettingsSchema } from './theme-settings'
import { defaultSettings, maxPanelWidth, minPanelWidth } from './layout-defaults'
import { remindersSchema, type RemindersSettings } from './reminders'
import { modelRoutingSchema, type ModelRouting } from './routing-settings'

// Comptes déclarés par agent (#692) : chacun a son dossier de config dans le profil de l'appli.
export const ACCOUNT_NAME_MAX_LENGTH = 64
export const accountName = z.string().trim().min(1).max(ACCOUNT_NAME_MAX_LENGTH)
const agentAccount = z.strictObject({ id: z.uuid(), name: accountName })
export type AgentAccount = z.output<typeof agentAccount>
export type AgentAccounts = { 'claude-code': AgentAccount[]; codex: AgentAccount[] }
export const noAgentAccounts: AgentAccounts = { 'claude-code': [], codex: [] }
const agentAccounts = z.object({
  'claude-code': z.array(agentAccount).catch([]),
  codex: z.array(agentAccount).catch([]),
})

const width = z.number().int().min(minPanelWidth).max(maxPanelWidth)
const panel = z.strictObject({ width, visible: z.boolean() })
const layout = z.strictObject({ left: panel, right: panel })
const keybindingOverrides = z.record(
  z.string().regex(/^[a-z0-9.-]{1,80}$/),
  z
    .string()
    .max(40)
    .refine((value) => normalizeKeybinding(value) === value),
)
const keybindings = keybindingOverrides.refine((overrides) => {
  const effective = [paletteKeybinding, ...Object.values({ ...panelCommandBindings, ...overrides })]
  return new Set(effective).size === effective.length
}, 'Raccourcis en conflit')

const panelDefaults = new Map<string, string>(Object.entries(panelCommandBindings))
const storedKeybindings = keybindingOverrides
  .transform((overrides) => {
    const compatible = { ...overrides }
    let reserved = new Set([paletteKeybinding])
    while (reserved.size > 0) {
      const restoredDefaults = new Set<string>()
      for (const [command, binding] of Object.entries(compatible)) {
        if (!reserved.has(binding)) continue
        delete compatible[command]
        // Un raccourci par défaut restauré peut déjà être utilisé par une autre action.
        const fallback = panelDefaults.get(command)
        if (fallback) restoredDefaults.add(fallback)
      }
      reserved = restoredDefaults
    }
    return compatible
  })
  .pipe(keybindings)

const orcaImport = z.strictObject({
  seen: z.boolean(),
  workspaces: z
    .string()
    .startsWith('/')
    .max(4096)
    .refine((path) => !path.includes('\0'))
    .optional(),
})
export const settingsSchema = z.strictObject({
  layout,
  keybindings: keybindings.default({}),
  orcaImport: orcaImport.optional(),
  theme: themeSettingsSchema.optional(),
  appearance: appearanceSchema,
})
export type Settings = z.output<typeof settingsSchema>
export const DEFAULT_AGENT_CONCURRENCY = 3
export const agentConcurrency = z.int().positive()
const ntfyTopicUrl = z.string().trim().max(2048).transform((value, ctx) => {
  const url = URL.canParse(value) ? new URL(value) : undefined
  if (url && !url.username && !url.password && !url.href.includes('?') &&
      !url.href.includes('#') && url.pathname !== '/') {
    const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' ||
      /^127\.\d+\.\d+\.\d+$/.test(url.hostname)
    if (url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) return url.href
  }
  ctx.addIssue({ code: 'custom', message: 'URL de sujet ntfy invalide.' })
  return z.NEVER
})

export const ntfySettingsSchema = z.strictObject({
  url: ntfyTopicUrl,
  token: z.string().max(512).regex(/^[A-Za-z0-9._~+/-]+=*$/).optional(),
})
export type NtfySettings = z.output<typeof ntfySettingsSchema>

export type StoredSettings = Settings & {
  notificationSound?: boolean
  maxConcurrentAgents?: number
  modelRouting?: ModelRouting
  ntfy?: NtfySettings
  reminders?: RemindersSettings
  disabledHooks?: Record<string, AgentHookId[]>
  agentAccounts?: AgentAccounts
}

function storedPanel(defaults: Settings['layout']['left']) {
  return z
    .object({ width: width.catch(defaults.width), visible: z.boolean().catch(defaults.visible) })
    .catch(defaults)
}

const storedSettings = z
  .object({
    layout: z
      .object({
        left: storedPanel(defaultSettings.layout.left),
        right: storedPanel(defaultSettings.layout.right),
      })
      .catch(defaultSettings.layout),
    keybindings: storedKeybindings.catch({}).default({}),
    orcaImport: orcaImport.optional().catch(undefined),
    theme: z.unknown().transform(decodeStoredTheme).optional(),
    appearance: appearanceSchema,
    notificationSound: z.boolean().optional().catch(undefined),
    maxConcurrentAgents: agentConcurrency.optional().catch(undefined),
    modelRouting: modelRoutingSchema.optional().catch(undefined),
    ntfy: ntfySettingsSchema.optional().catch(undefined),
    reminders: remindersSchema.optional().catch(undefined),
    // Par id de projet. Une liste illisible réactive les hooks de ce projet seulement.
    disabledHooks: z.record(z.string(), z.array(agentHookId).catch([])).optional().catch(undefined),
    agentAccounts: agentAccounts.optional().catch(undefined),
  })
  .catch(defaultSettings)

export function decodeSettings(value: unknown): StoredSettings {
  return storedSettings.parse(value)
}

// Adaptateur Claude Code : arguments du CLI et hooks injectés par --settings (JSON en ligne),
// sans jamais modifier ~/.claude. Les hooks appellent wu-notify, qui écrit sur le socket des agents.

import type { AgentHookId } from '../../../shared/agent-hooks'

export type NotifyTarget = { node: string; script: string }
type Hook = { matcher?: string; hooks: { type: 'command'; command: string; timeout: number; async?: true }[] }

export const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

// Le Node embarqué dans l'appli (ELECTRON_RUN_AS_NODE) : pas besoin de Node installé sur la machine.
const notifyCommand = ({ node, script }: NotifyTarget, event: string) =>
  `ELECTRON_RUN_AS_NODE=1 ${shellQuote(node)} ${shellQuote(script)} claude-code ${event}`

type StatusLine = { type: 'command'; command: string }

export function claudeHookSettings(
  notify: NotifyTarget,
  { statusLine = false, disabledHooks = [] }: { statusLine?: boolean; disabledHooks?: readonly AgentHookId[] } = {},
): { hooks: Record<string, Hook[]>; statusLine?: StatusLine } {
  const hook = (event: string, matcher?: string): Hook[] => [
    { matcher, hooks: [{ type: 'command', command: notifyCommand(notify, event), timeout: 5 }] },
  ]
  const settings: { hooks: Record<string, Hook[]>; statusLine?: StatusLine } = {
    // Seulement si l'utilisateur n'a pas la sienne : elle lit `rate_limits` sur l'entrée standard.
    ...(statusLine && { statusLine: { type: 'command', command: notifyCommand(notify, 'rate-limits') } }),
    hooks: {
      // Seul hook qui prouve que l'invite est atteignable : Claude Code ne lance aucun hook avant l'écran de confiance.
      SessionStart: hook('session-ready'),
      UserPromptSubmit: hook('prompt-submitted'),
      // Le rappel après un tour terminé et les notifications d’authentification ne bloquent pas Claude.
      Notification: hook('needs-input', 'permission_prompt|elicitation_dialog|elicitation_url_dialog'),
      Stop: hook('turn-finished'),
      PreToolUse: [{
        hooks: [{ type: 'command', command: notifyCommand(notify, 'activity'), timeout: 5, async: true }],
      }],
    },
  }
  const enabled = Object.entries(settings.hooks).filter(([event]) => !(disabledHooks as readonly string[]).includes(event))
  return { ...settings, hooks: Object.fromEntries(enabled) }
}

export function claudeArgs(opts: {
  sessionId: string
  resume: boolean
  notify: NotifyTarget
  statusLine?: boolean
  disabledHooks?: readonly AgentHookId[]
  model?: string
  effort?: string
}): string[] {
  // Notre id de session devient celui de Claude : la reprise est un simple --resume <id>.
  const session = opts.resume ? ['--resume', opts.sessionId] : ['--session-id', opts.sessionId]
  const settings = ['--settings', JSON.stringify(claudeHookSettings(opts.notify, opts))]
  // Une session existante garde son modèle : le choix ne vaut que pour un lancement neuf.
  const model = opts.resume || !opts.model ? [] : ['--model', opts.model]
  const effort = opts.resume || !opts.effort ? [] : ['--effort', opts.effort]
  // Le prompt n'est jamais un argument : tout le système peut lire les arguments d'un processus.
  return [...session, ...settings, ...model, ...effort]
}

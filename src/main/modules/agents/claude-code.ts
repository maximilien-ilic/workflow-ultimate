// Adaptateur Claude Code : arguments du CLI et hooks injectés par --settings (JSON en ligne),
// sans jamais modifier ~/.claude. Les hooks appellent wu-notify, qui écrit sur le socket des agents.

export type NotifyTarget = { node: string; script: string }
type Hook = { matcher?: string; hooks: { type: 'command'; command: string; timeout: number; async?: true }[] }

export const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

// Le Node embarqué dans l'appli (ELECTRON_RUN_AS_NODE) : pas besoin de Node installé sur la machine.
const notifyCommand = ({ node, script }: NotifyTarget, event: string) =>
  `ELECTRON_RUN_AS_NODE=1 ${shellQuote(node)} ${shellQuote(script)} claude-code ${event}`

type StatusLine = { type: 'command'; command: string }

export function claudeHookSettings(
  notify: NotifyTarget,
  { statusLine = false }: { statusLine?: boolean } = {},
): { hooks: Record<string, Hook[]>; statusLine?: StatusLine } {
  const hook = (event: string, matcher?: string): Hook[] => [
    { matcher, hooks: [{ type: 'command', command: notifyCommand(notify, event), timeout: 5 }] },
  ]
  return {
    // Seulement si l'utilisateur n'a pas la sienne : elle lit `rate_limits` sur l'entrée standard.
    ...(statusLine && { statusLine: { type: 'command', command: notifyCommand(notify, 'rate-limits') } }),
    hooks: {
      UserPromptSubmit: hook('prompt-submitted'),
      // Le rappel après un tour terminé et les notifications d’authentification ne bloquent pas Claude.
      Notification: hook('needs-input', 'permission_prompt|elicitation_dialog|elicitation_url_dialog'),
      Stop: hook('turn-finished'),
      PreToolUse: [{
        hooks: [{ type: 'command', command: notifyCommand(notify, 'activity'), timeout: 5, async: true }],
      }],
    },
  }
}

export function claudeArgs(opts: {
  sessionId: string
  resume: boolean
  prompt?: string
  notify: NotifyTarget
  statusLine?: boolean
  model?: string
  effort?: string
}): string[] {
  // Notre id de session devient celui de Claude : la reprise est un simple --resume <id>.
  const session = opts.resume ? ['--resume', opts.sessionId] : ['--session-id', opts.sessionId]
  const settings = ['--settings', JSON.stringify(claudeHookSettings(opts.notify, { statusLine: opts.statusLine }))]
  // Une session existante garde son modèle : le choix ne vaut que pour un lancement neuf.
  const model = opts.resume || !opts.model ? [] : ['--model', opts.model]
  const effort = opts.resume || !opts.effort ? [] : ['--effort', opts.effort]
  // `--` : un prompt qui commence par un tiret reste un prompt, jamais une option.
  const prompt = !opts.resume && opts.prompt ? ['--', opts.prompt] : []
  return [...session, ...settings, ...model, ...effort, ...prompt]
}

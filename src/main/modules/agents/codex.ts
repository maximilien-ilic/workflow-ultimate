import type { AgentHookId } from '../../../shared/agent-hooks'
import type { NotifyTarget } from './claude-code'

export function codexArgs(opts: {
  notify: NotifyTarget
  resumeId?: string
  model?: string
  effort?: string
  disabledHooks?: readonly AgentHookId[]
}): string[] {
  const command = [
    'env',
    'ELECTRON_RUN_AS_NODE=1',
    opts.notify.node,
    opts.notify.script,
    'codex',
    'turn-finished',
  ]
  // Un tableau de chaînes JSON est aussi un tableau TOML, sans interprétation par un shell.
  const notify = JSON.stringify(command).replaceAll('\u007f', '\\u007f')
  const args = opts.disabledHooks?.includes('notify') ? [] : ['-c', `notify=${notify}`]
  if (opts.resumeId) return [...args, 'resume', opts.resumeId]
  if (opts.model) args.push('-m', opts.model)
  if (opts.effort) args.push('-c', `model_reasoning_effort=${JSON.stringify(opts.effort)}`)
  return args
}

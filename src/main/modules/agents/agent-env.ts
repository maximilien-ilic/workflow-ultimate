import type { AgentKind } from './socket'

// Liste fermée de l'environnement d'un processus d'agent : tout le reste du shell de lancement
// (jetons de déploiement, clés cloud, etc.) n'est pas transmis. Le terminal interactif garde le sien.
const AGENT_ENV_NAMES = new Set([
  'PATH',
  'HOME',
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'DBUS_SESSION_BUS_ADDRESS',
  'LANG',
  'TERM',
  'SSH_AUTH_SOCK',
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'SHELL',
  'USER',
  'LOGNAME',
  'TMPDIR',
  'EDITOR',
  'VISUAL',
])

// `WU_` : variables de l'appli (socket et id de session des hooks, scénario du faux agent des e2e).
// COLORTERM est fixé par l'appli (AGENT_TERMINAL_ENV), pas hérité.
const AGENT_ENV_PREFIXES = ['XDG_', 'LC_', 'WU_']

// Clés du fournisseur : seul l'agent lancé reçoit les siennes.
const PROVIDER_ENV_PREFIXES: Record<AgentKind, string[]> = {
  'claude-code': ['ANTHROPIC_', 'CLAUDE_'],
  codex: ['OPENAI_', 'CODEX_'],
}

const AGENT_TERMINAL_ENV = { TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'workflow-ultimate' }

export function agentEnv(agent: AgentKind, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const prefixes = [...AGENT_ENV_PREFIXES, ...PROVIDER_ENV_PREFIXES[agent]]
  const kept: Record<string, string> = {}
  for (const [key, value] of Object.entries(env))
    if (value !== undefined && (AGENT_ENV_NAMES.has(key) || prefixes.some((prefix) => key.startsWith(prefix))))
      kept[key] = value
  return { ...kept, ...AGENT_TERMINAL_ENV }
}

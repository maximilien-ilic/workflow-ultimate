import type { AgentKind } from './socket'

// Liste fermée de l'environnement d'un processus d'agent : tout le reste du shell de lancement
// (jetons de déploiement, clés cloud, etc.) n'est pas transmis. Le terminal interactif garde le sien.
const AGENT_ENV_NAMES = new Set([
  'PATH',
  'HOME',
  'DISPLAY',
  'XAUTHORITY', // sans lui, DISPLAY ne suffit pas sous X11 (Plasma X11, xvfb) : la CLI de l'appli ne démarre pas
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
  'WU_AGENT_SOCKET',
  'WU_SESSION_ID',
  'WU_CLAUDE_BIN',
  'WU_CODEX_BIN',
])

const AGENT_ENV_PREFIXES = ['XDG_', 'LC_']
const TEST_FIXTURE_ENV_NAMES = new Set([
  'WU_FAKE_AGENT_SCENARIO',
  'WU_FAKE_AGENT_REVIEW_CAPTURE',
  'WU_FAKE_AGENT_BIN',
  'WU_FAKE_AGENT_PROMPT',
  'WU_FAKE_AGENT_TRUST',
  'WU_FAKE_AGENT_RETRY_MARKER',
])

// Clés du fournisseur : seul l'agent lancé reçoit les siennes.
const PROVIDER_ENV_PREFIXES: Record<AgentKind, string[]> = {
  'claude-code': ['ANTHROPIC_', 'CLAUDE_'],
  codex: ['OPENAI_', 'CODEX_'],
}

const AGENT_TERMINAL_ENV = { TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'workflow-ultimate' }

function keptEnv(env: NodeJS.ProcessEnv, prefixes: string[], allowTestFixtures: boolean): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    const allowed = AGENT_ENV_NAMES.has(key) || prefixes.some((prefix) => key.startsWith(prefix)) ||
      (allowTestFixtures && TEST_FIXTURE_ENV_NAMES.has(key))
    if (value !== undefined && allowed) kept[key] = value
  }
  return kept
}

export function agentEnv(agent: AgentKind, env: NodeJS.ProcessEnv = process.env, allowTestFixtures = false): Record<string, string> {
  return { ...keptEnv(env, [...AGENT_ENV_PREFIXES, ...PROVIDER_ENV_PREFIXES[agent]], allowTestFixtures), ...AGENT_TERMINAL_ENV }
}

// Code écrit par un agent mais lancé par l'appli (tests d'une recette) : la même liste fermée, sans clé de fournisseur.
export function untrustedCodeEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return keptEnv(env, AGENT_ENV_PREFIXES, false)
}

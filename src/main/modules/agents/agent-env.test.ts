import { describe, expect, it } from 'vitest'
import { agentEnv } from './agent-env'

const BASE = {
  PATH: '/usr/bin',
  HOME: '/home/u',
  SSH_AUTH_SOCK: '/run/ssh.sock',
  GH_TOKEN: 'gh-token',
  GITHUB_TOKEN: 'github-token',
  DISPLAY: ':0',
  XAUTHORITY: '/run/user/1000/xauth_abc',
  WAYLAND_DISPLAY: 'wayland-0',
  DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/bus',
  XDG_RUNTIME_DIR: '/run/user/1000',
  LANG: 'fr_FR.UTF-8',
  LC_ALL: 'C',
  SHELL: '/bin/zsh',
  USER: 'u',
  LOGNAME: 'u',
  TMPDIR: '/tmp/u',
  EDITOR: 'nvim',
  VISUAL: 'nvim',
}

describe('agentEnv', () => {
  it("n'expose pas à un agent une variable secrète exportée pour un autre outil", () => {
    const env = agentEnv('claude-code', { ...BASE, DEPLOY_SECRET: 'x', AWS_SECRET_ACCESS_KEY: 'y', NPM_TOKEN: 'z' })
    expect(env).not.toHaveProperty('DEPLOY_SECRET')
    expect(env).not.toHaveProperty('AWS_SECRET_ACCESS_KEY')
    expect(env).not.toHaveProperty('NPM_TOKEN')
    expect(env).toMatchObject({ PATH: '/usr/bin', HOME: '/home/u', SSH_AUTH_SOCK: '/run/ssh.sock', GH_TOKEN: 'gh-token' })
  })

  it('garde la liste fermée : session graphique, locale, XDG, shell, utilisateur, éditeur, jetons git et gh', () => {
    expect(agentEnv('codex', BASE)).toMatchObject(BASE)
  })

  it("ne transmet que les clés du fournisseur de l'agent lancé", () => {
    const env = { ...BASE, ANTHROPIC_API_KEY: 'a', CLAUDE_CONFIG_DIR: '/c', OPENAI_API_KEY: 'o', CODEX_HOME: '/x' }
    const claude = agentEnv('claude-code', env)
    expect(claude).toMatchObject({ ANTHROPIC_API_KEY: 'a', CLAUDE_CONFIG_DIR: '/c' })
    expect(claude).not.toHaveProperty('OPENAI_API_KEY')
    expect(claude).not.toHaveProperty('CODEX_HOME')
    const codex = agentEnv('codex', env)
    expect(codex).toMatchObject({ OPENAI_API_KEY: 'o', CODEX_HOME: '/x' })
    expect(codex).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(codex).not.toHaveProperty('CLAUDE_CONFIG_DIR')
  })

  it("retire Electron et les redirections git, et fixe le terminal de l'appli", () => {
    const env = agentEnv('codex', { ...BASE, ELECTRON_RUN_AS_NODE: '1', GIT_DIR: '/autre/.git' })
    expect(env).not.toHaveProperty('ELECTRON_RUN_AS_NODE')
    expect(env).not.toHaveProperty('GIT_DIR')
    expect(env).toMatchObject({ TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'workflow-ultimate' })
  })

  it("garde les variables de l'appli nécessaires aux hooks", () => {
    const app = {
      WU_SESSION_ID: 's', WU_AGENT_SOCKET: '/run/wu.sock', WU_CLAUDE_BIN: '/bin/claude', WU_CODEX_BIN: '/bin/codex',
    }
    const env = agentEnv('claude-code', { ...BASE, ...app, WU_DEPLOY_SECRET: 'factice', WU_FAKE_AGENT_SCENARIO: 'question' })
    expect(env).toMatchObject(app)
    expect(env).not.toHaveProperty('WU_DEPLOY_SECRET')
    expect(env).not.toHaveProperty('WU_FAKE_AGENT_SCENARIO')
  })

  it('ne transmet que les variables de test nommées lorsque les fixtures sont activées', () => {
    const env = agentEnv('codex', { ...BASE, WU_FAKE_AGENT_SCENARIO: 'question', WU_FAKE_AGENT_SECRET: 'factice' }, true)
    expect(env.WU_FAKE_AGENT_SCENARIO).toBe('question')
    expect(env).not.toHaveProperty('WU_FAKE_AGENT_SECRET')
  })
})

import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { appDirectory } from '../shell/paths'
import { handle } from '../shell/ipc'
import { readAgentAccounts, updateAgentAccounts } from '../shell/settings'
import type { AgentKind } from './socket'

// Le CLI lit sa config (et ses identifiants) dans ce dossier, jamais dans ~/.claude ni ~/.codex.
const CONFIG_DIR_ENV: Record<AgentKind, string> = { 'claude-code': 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME' }

const accountDirectory = (agent: AgentKind, id: string) => join(appDirectory('data'), 'accounts', agent, id)

export function accountEnv(agent: AgentKind, id: string): Record<string, string> {
  if (!readAgentAccounts()[agent].some((account) => account.id === id)) throw new Error('Compte inconnu ou supprimé.')
  const directory = accountDirectory(agent, id)
  // Codex refuse un CODEX_HOME absent ; la connexion se fait ensuite par le CLI, dans son terminal.
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  return { [CONFIG_DIR_ENV[agent]]: directory }
}

// `inUse` : vrai quand une session ouverte tourne avec ce compte.
export function registerAccountHandlers(inUse: (id: string) => boolean): void {
  handle('agents:accounts', readAgentAccounts)
  handle('agents:addAccount', ({ agent, name }) =>
    updateAgentAccounts((accounts) => ({ ...accounts, [agent]: [...accounts[agent], { id: randomUUID(), name }] })))
  handle('agents:removeAccount', ({ agent, id }) => {
    // Le dossier contient la connexion du CLI : un agent ouvert la perdrait en cours de route.
    if (inUse(id)) throw new Error('Une session ouverte utilise ce compte : fermez-la avant de le supprimer.')
    const accounts = updateAgentAccounts((saved) => ({ ...saved, [agent]: saved[agent].filter((account) => account.id !== id) }))
    rmSync(accountDirectory(agent, id), { recursive: true, force: true })
    return accounts
  })
}

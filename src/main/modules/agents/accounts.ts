import { randomUUID } from 'node:crypto'
import { chmodSync, lstatSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { z } from 'zod'
import { appDirectory } from '../shell/paths'
import { handle } from '../shell/ipc'
import { readAgentAccounts, updateAgentAccounts } from '../shell/settings'
import type { AgentKind } from './socket'

// Le CLI lit sa config (et ses identifiants) dans ce dossier, jamais dans ~/.claude ni ~/.codex.
const CONFIG_DIR_ENV: Record<AgentKind, string> = { 'claude-code': 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME' }

const PRIVATE_MODE = 0o700
const accountId = z.uuid()

// Crée ou vérifie un niveau du chemin : jamais un lien symbolique, toujours 0700, même s'il existait déjà.
function privateDirectory(path: string): void {
  try {
    mkdirSync(path, { mode: PRIVATE_MODE })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const stat = lstatSync(path)
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`Dossier de compte refusé (lien symbolique ou fichier) : ${path}`)
  if ((stat.mode & 0o777) !== PRIVATE_MODE) chmodSync(path, PRIVATE_MODE)
}

function assertDeclared(agent: AgentKind, id: string): void {
  if (!accountId.safeParse(id).success || !readAgentAccounts()[agent].some((account) => account.id === id))
    throw new Error('Compte inconnu ou supprimé.')
}

// Dossier d'un compte déclaré, vérifié niveau par niveau (racine, agent, compte) puis par son chemin réel.
function accountDirectory(agent: AgentKind, id: string): string {
  assertDeclared(agent, id)
  const root = join(appDirectory('data'), 'accounts')
  mkdirSync(dirname(root), { recursive: true, mode: PRIVATE_MODE })
  const directory = join(root, agent, id)
  for (const level of [root, join(root, agent), directory]) privateDirectory(level)
  if (!realpathSync(directory).startsWith(realpathSync(root) + sep)) throw new Error(`Dossier de compte hors du profil : ${directory}`)
  return directory
}

export function accountEnv(agent: AgentKind, id: string): Record<string, string> {
  // Codex refuse un CODEX_HOME absent ; la connexion se fait ensuite par le CLI, dans son terminal.
  return { [CONFIG_DIR_ENV[agent]]: accountDirectory(agent, id) }
}

// `inUse` : vrai quand une session ouverte tourne avec ce compte.
export function registerAccountHandlers(inUse: (id: string) => boolean): void {
  handle('agents:accounts', readAgentAccounts)
  handle('agents:addAccount', ({ agent, name }) =>
    updateAgentAccounts((accounts) => ({ ...accounts, [agent]: [...accounts[agent], { id: randomUUID(), name }] })))
  handle('agents:removeAccount', ({ agent, id }) => {
    // Le dossier contient la connexion du CLI : un agent ouvert la perdrait en cours de route.
    if (inUse(id)) throw new Error('Une session ouverte utilise ce compte : fermez-la avant de le supprimer.')
    // Vérifié avant tout effacement : un compte refusé reste dans la liste, son dossier intact.
    const directory = accountDirectory(agent, id)
    // Réglages d'abord : s'ils échouent, le compte reste déclaré avec sa connexion.
    const accounts = updateAgentAccounts((saved) => ({ ...saved, [agent]: saved[agent].filter((account) => account.id !== id) }))
    // shortcut: un lien posé entre la vérification et rmSync n'est pas vu, à durcir si un autre processus écrit dans le profil.
    // shortcut: un échec ici laisse un dossier orphelin, à nettoyer au démarrage si besoin.
    try {
      rmSync(directory, { recursive: true, force: true })
    } catch (cause) {
      throw new Error(`Compte retiré, mais son dossier ${directory} n’a pas pu être effacé : supprimez-le à la main.`, { cause })
    }
    return accounts
  })
}

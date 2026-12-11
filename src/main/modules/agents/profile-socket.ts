import { createHash } from 'node:crypto'
import { app } from 'electron'
import { agentSocketPath, isOwnCliSocket } from './socket'

// Un socket par profil (userData) : une version de dev, l'appli installée et les tests e2e parallèles
// ne se disputent pas le même socket. Partagé par le démarrage, la page Diagnostic et la CLI (`role`).
export async function profileSocketPath(role?: 'cli'): Promise<string> {
  const profile = createHash('sha256').update(app.getPath('userData')).digest('hex').slice(0, 8)
  return agentSocketPath({ profile: role ? `${profile}-${role}` : profile })
}

// Le socket CLI visé par une commande : le profil nommé par --user-data-dir, sinon, depuis un agent,
// celui de l'instance qui l'a lancé (WU_CLI_SOCKET, s'il passe les contrôles), sinon le profil par défaut.
export async function cliTargetSocketPath(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  // shortcut: le socket CLI d'une autre instance du même utilisateur passe ces contrôles, car la CLI ne connaît pas le hash attendu ; à revoir si les instances doivent s'isoler entre elles.
  const inherited = app.commandLine.hasSwitch('user-data-dir') ? undefined : env['WU_CLI_SOCKET']
  return inherited && (await isOwnCliSocket(inherited)) ? inherited : profileSocketPath('cli')
}

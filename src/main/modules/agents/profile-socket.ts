import { createHash } from 'node:crypto'
import { app } from 'electron'
import { agentSocketPath } from './socket'

// Un socket par profil (userData) : une version de dev, l'appli installée et les tests e2e parallèles
// ne se disputent pas le même socket. Partagé par le démarrage, la page Diagnostic et la CLI (`role`).
export async function profileSocketPath(role?: 'cli'): Promise<string> {
  const profile = createHash('sha256').update(app.getPath('userData')).digest('hex').slice(0, 8)
  return agentSocketPath({ profile: role ? `${profile}-${role}` : profile })
}

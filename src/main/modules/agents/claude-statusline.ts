import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const MANAGED_SETTINGS = '/etc/claude-code/managed-settings.json'

function configuredIn(file: string): boolean {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT' && (error as NodeJS.ErrnoException).code !== 'ENOTDIR'
  }
  try {
    return Object.hasOwn(JSON.parse(text) as object, 'statusLine')
  } catch {
    // Un fichier illisible : on ne parie pas qu'il n'y a pas de barre d'état à remplacer.
    return true
  }
}

// `managed` : réglages de l'administrateur, injectable pour que les tests n'utilisent que des fichiers temporaires.
export type SettingsLocation = { cwd: string; env?: NodeJS.ProcessEnv; home?: string; managed?: string }

// Réglages que Claude Code lit pour ce worktree, du plus général au plus local, puis ceux de l'administrateur (prioritaires).
// shortcut: seuls le dossier du worktree et la config utilisateur sont lus (pas un `.claude/` d'un dossier parent), à étendre si ça arrive.
export function claudeSettingsFiles({ cwd, env = process.env, home = homedir(), managed = MANAGED_SETTINGS }: SettingsLocation): string[] {
  const userDirectory = env['CLAUDE_CONFIG_DIR'] || join(home, '.claude')
  return [
    join(userDirectory, 'settings.json'),
    join(cwd, '.claude', 'settings.json'),
    join(cwd, '.claude', 'settings.local.json'),
    managed,
  ]
}

// `--settings` l'emporte sur les réglages de l'utilisateur : on n'ajoute la nôtre que s'il n'en a aucune.
export function userHasStatusLine(location: SettingsLocation): boolean {
  return claudeSettingsFiles(location).some(configuredIn)
}

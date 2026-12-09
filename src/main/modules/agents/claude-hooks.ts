import { readFileSync } from 'node:fs'
import { claudeSettingsFiles } from './claude-statusline'

function disablesHooks(file: string): boolean {
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as { disableAllHooks?: unknown }).disableAllHooks === true
  } catch {
    // Fichier absent ou illisible : on ne parie pas que les hooks sont coupés.
    return false
  }
}

// Sans hooks, Claude Code ne signale jamais SessionStart : l'appli ne peut pas savoir quand envoyer le prompt.
// Lecture seule : la config de l'utilisateur n'est jamais modifiée.
// shortcut: un réglage local qui remet les hooks (disableAllHooks: false) sur un réglage utilisateur coupé n'est pas pris en compte, à gérer si ça arrive.
export const userDisablesHooks = (location: { cwd: string; env?: NodeJS.ProcessEnv; home?: string }): boolean =>
  claudeSettingsFiles(location).some(disablesHooks)

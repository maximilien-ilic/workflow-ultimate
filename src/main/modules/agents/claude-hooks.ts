import { readFileSync } from 'node:fs'
import { claudeSettingsFiles, type SettingsLocation } from './claude-statusline'

function hooksSetting(file: string): boolean | undefined {
  try {
    const value = (JSON.parse(readFileSync(file, 'utf8')) as { disableAllHooks?: unknown }).disableAllHooks
    return typeof value === 'boolean' ? value : undefined
  } catch {
    return undefined // fichier absent ou illisible : il ne tranche pas
  }
}

// Sans hooks, Claude Code ne signale jamais SessionStart : l'appli ne peut pas savoir quand envoyer le prompt.
// Même priorité que Claude Code : la dernière valeur booléenne gagne (utilisateur, projet, local, puis administrateur).
// Lecture seule : la config de l'utilisateur n'est jamais modifiée.
export const userDisablesHooks = (location: SettingsLocation): boolean =>
  claudeSettingsFiles(location).map(hooksSetting).findLast((value) => value !== undefined) ?? false

import { maxAgentPromptLength } from './ipc'

// Le bas d'une sortie de terminal contient l'erreur : on garde la fin si la sélection est trop longue.
export const MAX_SELECTION_CHARACTERS = 8000
const INTRO = 'Corrige cette erreur, relance les vérifications concernées, puis dis-moi ce que tu as changé.'

export function fixSelectionPrompt(selection: string): string {
  const text = selection.trim().slice(-MAX_SELECTION_CHARACTERS)
  if (!text) throw new Error('Sélectionnez d’abord le message d’erreur dans le terminal.')
  return `${INTRO}\n\n\`\`\`\n${text}\n\`\`\``.slice(0, maxAgentPromptLength)
}

export function fixCiPrompt({ title, url, failing }: { title: string; url: string; failing: string[] }): string {
  if (!failing.length) throw new Error('Aucune vérification CI en échec pour ce worktree.')
  const checks = failing.map((name) => `- ${name}`).join('\n')
  return [
    INTRO,
    `Pull request : ${title}\n${url}`,
    `Vérifications en échec :\n${checks}`,
    'Lis le journal avec `gh pr checks` puis `gh run view --log-failed`.',
  ].join('\n\n').slice(0, maxAgentPromptLength)
}

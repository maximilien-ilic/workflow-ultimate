import { z } from 'zod'

// Hooks que l'appli ajoute au lancement d'un agent, avec ce qu'on perd en les coupant.
export const agentHooks = [
  { id: 'SessionStart', agent: 'Claude Code', role: 'Signale que Claude est prêt.', without: 'Le prompt initial n’est pas envoyé : il reste à copier.' },
  { id: 'UserPromptSubmit', agent: 'Claude Code', role: 'Signale le début d’un tour.', without: 'Une demande tapée au terminal ne fait pas passer l’agent à « travaille ».' },
  { id: 'Notification', agent: 'Claude Code', role: 'Signale une demande d’autorisation ou de réponse.', without: 'Pas d’état « attend une réponse » ni d’alerte pendant un tour.' },
  { id: 'Stop', agent: 'Claude Code', role: 'Signale la fin d’un tour.', without: 'L’agent reste « travaille » : pas de point de reprise, de message en file ni de proposition mémoire.' },
  { id: 'PreToolUse', agent: 'Claude Code', role: 'Indique l’activité en cours (code, tests, relecture).', without: 'L’activité n’est plus affichée.' },
  { id: 'notify', agent: 'Codex', role: 'Signale la fin d’un tour et l’identifiant du fil.', without: 'Pas de fin de tour, de point de reprise ni de reprise de session. Votre notify personnel, s’il existe, s’applique.' },
] as const

export type AgentHookId = (typeof agentHooks)[number]['id']
export const agentHookId = z.enum(agentHooks.map(({ id }) => id))

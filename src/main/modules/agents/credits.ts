import type { AgentCredits, CreditsAgent, QuotaWindow } from '../../../shared/credits'

export const CODEX_REFRESH_INTERVAL_MS = 10 * 60_000
const CLAUDE_NO_DATA = 'Aucune limite reçue : elles viennent de la barre d’état d’une session Claude Code lancée ici.'
const CLAUDE_OWN_STATUS_LINE = 'Votre barre d’état Claude Code est conservée : l’appli ne lit pas ses limites.'

type Options = { readCodex: () => Promise<QuotaWindow[]>; now?: () => number; onChange?: () => void }

// Quota connu de chaque agent. Rien n'est deviné : sans source fiable, l'état est « inconnu » avec sa raison.
export function createCredits({ readCodex, now = Date.now, onChange = () => {} }: Options) {
  const state = new Map<CreditsAgent, AgentCredits>([
    ['claude-code', { agent: 'claude-code', status: 'unknown', reason: CLAUDE_NO_DATA, checkedAt: null }],
    ['codex', { agent: 'codex', status: 'unknown', reason: 'Pas encore lu.', checkedAt: null }],
  ])
  let reading: Promise<void> | undefined

  const set = (credits: AgentCredits) => {
    state.set(credits.agent, credits)
    onChange()
  }
  const get = () => [...state.values()]

  async function readCodexNow(): Promise<void> {
    try {
      set({ agent: 'codex', status: 'known', windows: await readCodex(), checkedAt: now() })
    } catch (error) {
      set({ agent: 'codex', status: 'unknown', reason: `Codex n’a pas fourni son quota (${(error as Error).message}).`, checkedAt: now() })
    }
  }

  return {
    get,
    // Relit Codex ; les appels simultanés partagent une seule lecture.
    async refresh(): Promise<AgentCredits[]> {
      await (reading ??= readCodexNow().finally(() => (reading = undefined)))
      return get()
    },
    // Se termine quand la lecture Codex en cours (s'il y en a une) est finie, processus compris.
    idle: (): Promise<void> => reading ?? Promise.resolve(),
    reportClaude: (windows: QuotaWindow[]) => set({ agent: 'claude-code', status: 'known', windows, checkedAt: now() }),
    // L'utilisateur a sa propre barre d'état : on ne la remplace pas, donc rien à lire (sauf un quota déjà reçu).
    claudeStatusLineIsUsers() {
      if (state.get('claude-code')?.status === 'unknown') {
        set({ agent: 'claude-code', status: 'unknown', reason: CLAUDE_OWN_STATUS_LINE, checkedAt: null })
      }
    },
  }
}

export type Credits = ReturnType<typeof createCredits>

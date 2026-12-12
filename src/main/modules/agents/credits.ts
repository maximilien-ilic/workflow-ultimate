import type { AgentCredits, CreditsAgent, QuotaWindow } from '../../../shared/credits'

export const CODEX_REFRESH_INTERVAL_MS = 10 * 60_000
const CLAUDE_NO_DATA = 'Aucune limite reçue : elles viennent de la barre d’état d’une session Claude Code lancée ici.'
const CLAUDE_OWN_STATUS_LINE = 'Votre barre d’état Claude Code est conservée : l’appli ne lit pas ses limites.'

// Clé du compte par défaut (session sans compte déclaré).
const DEFAULT_ACCOUNT = ''

// `readCodex(account)` lit le quota dans le dossier du compte ; sans compte, dans le dossier par défaut.
type Options = { readCodex: (account?: string) => Promise<QuotaWindow[]>; now?: () => number; onChange?: () => void }

// Quota connu de chaque agent. Rien n'est deviné : sans source fiable, l'état est « inconnu » avec sa raison.
export function createCredits({ readCodex, now = Date.now, onChange = () => {} }: Options) {
  const state = new Map<CreditsAgent, AgentCredits>([
    ['claude-code', { agent: 'claude-code', status: 'unknown', reason: CLAUDE_NO_DATA, checkedAt: null }],
    ['codex', { agent: 'codex', status: 'unknown', reason: 'Pas encore lu.', checkedAt: null }],
  ])
  // Quota Claude reçu de chaque compte : la barre d'état d'un compte n'écrase pas celui d'un autre.
  const claudeByAccount = new Map<string, AgentCredits>()
  let reading: Promise<void> | undefined
  const accountReads = new Set<Promise<AgentCredits>>()

  const set = (credits: AgentCredits) => {
    state.set(credits.agent, credits)
    onChange()
  }
  const get = () => [...state.values()]

  async function readCodexAccount(account: string): Promise<AgentCredits> {
    try {
      return { agent: 'codex', status: 'known', windows: await readCodex(account), checkedAt: now() }
    } catch (error) {
      return { agent: 'codex', status: 'unknown', reason: `Codex n’a pas fourni le quota de ce compte (${(error as Error).message}).`, checkedAt: now() }
    }
  }

  function trackedRead(account: string): Promise<AgentCredits> {
    const read = readCodexAccount(account).finally(() => accountReads.delete(read))
    accountReads.add(read)
    return read
  }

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
    idle: async (): Promise<void> => {
      await Promise.all([reading, ...accountReads])
    },
    // Quota du compte enregistré sur une session (null = compte par défaut) ; undefined si ce compte n'a rien mesuré.
    // Il reste dans le processus principal : le renderer ne voit que le quota de chaque agent.
    async forAccount(agent: CreditsAgent, account: string | null): Promise<AgentCredits | undefined> {
      if (agent === 'claude-code') return claudeByAccount.get(account ?? DEFAULT_ACCOUNT)
      return account ? trackedRead(account) : state.get('codex')
    },
    reportClaude(windows: QuotaWindow[], account?: string) {
      const credits: AgentCredits = { agent: 'claude-code', status: 'known', windows, checkedAt: now() }
      claudeByAccount.set(account ?? DEFAULT_ACCOUNT, credits)
      set(credits)
    },
    // L'utilisateur a sa propre barre d'état : on ne la remplace pas, donc rien à lire (sauf un quota déjà reçu).
    claudeStatusLineIsUsers() {
      if (state.get('claude-code')?.status === 'unknown') {
        set({ agent: 'claude-code', status: 'unknown', reason: CLAUDE_OWN_STATUS_LINE, checkedAt: null })
      }
    },
  }
}

export type Credits = ReturnType<typeof createCredits>

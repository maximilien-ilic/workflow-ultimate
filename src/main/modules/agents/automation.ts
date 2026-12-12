import type { DatabaseSync } from 'node:sqlite'
import type { WebContents } from 'electron'
import { exhaustedUntil, type AgentCredits, type CreditsAgent } from '../../../shared/credits'
import type { AutomationChanged, ScheduledKind } from '../../../shared/schedule'
import type { AgentSession, AgentState } from '../../../shared/ipc'
import { handle } from '../shell/ipc'
import { createActivityLog } from './activity-log'
import { CODEX_REFRESH_INTERVAL_MS, createCredits } from './credits'
import { readCodexQuota } from './codex-quota'
import { createScheduler } from './scheduler'
import type { AgentSessions } from './sessions'
import type { AgentKind } from './socket'

// La reprise envoie seulement ce message : jamais d'achat de crédits ni de changement d'offre.
export const RESUME_PROMPT = 'Continue la tâche en cours.'
// Marge après l'heure annoncée : le serveur peut rendre le quota quelques secondes plus tard.
export const RESUME_MARGIN_MS = 60_000
// Disponibilité vérifiable : un prompt n'est envoyé qu'à une session « terminée » ; une reprise aussi à une session « en erreur »
// (arrêt sur limite). Sinon l'envoi est noté en échec avec la raison.
const AVAILABLE_STATES: Record<ScheduledKind, AgentState[]> = { prompt: ['done'], resume: ['done', 'error'] }

const unknownQuota = (credits: AgentCredits | undefined) =>
  `Quota inconnu pour le compte de cette session${credits?.status === 'unknown' ? ` : ${credits.reason}` : '.'}`

// Services indépendants : quota, journal d'activité, envois programmés. D'autres modules s'y branchent
// par `credits`, `activity` et `scheduler`, sans passer par l'IPC.
// Dossier de config d'un compte déclaré (CODEX_HOME) : la lecture du quota d'un compte s'y fait.
type AccountEnv = (agent: AgentKind, account: string) => Record<string, string>

export function createAutomation(db: DatabaseSync, { codexBin, accountEnv }: { codexBin: string; accountEnv: AccountEnv }) {
  const observers = new Set<WebContents>()
  const notify = (kind: AutomationChanged['kind']) => {
    for (const owner of observers) if (!owner.isDestroyed()) owner.send('automation:changed', { kind } satisfies AutomationChanged)
  }
  const watch = (sender: WebContents) => {
    if (observers.has(sender)) return
    observers.add(sender)
    sender.once('destroyed', () => observers.delete(sender))
  }
  // Fermeture de l'appli : une lecture Codex en cours est interrompue avec son processus.
  const lifecycle = new AbortController()
  const readCodex = (account?: string) => readCodexQuota({
    bin: codexBin,
    signal: lifecycle.signal,
    ...(account && { env: { ...process.env, ...accountEnv('codex', account) } }),
  })
  const credits = createCredits({ readCodex, onChange: () => notify('credits') })
  const activity = createActivityLog(db)

  // Les handlers existent après le lancement des agents : ils en ont besoin pour écrire dans leurs terminaux.
  function start(agents: Pick<AgentSessions, 'sendPrompt' | 'interrupt'>) {
    const scheduler = createScheduler(db, {
      // Une reprise ne part que si la session n'a pas bougé depuis sa programmation (sinon elle a repris ailleurs).
      send: (sessionId, text, kind, armedAt) =>
        agents.sendPrompt(sessionId, text, AVAILABLE_STATES[kind], kind === 'resume' ? armedAt : undefined),
      interrupt: agents.interrupt,
      onChange: () => notify('schedule'),
    })
    scheduler.start()
    void credits.refresh()
    const timer = setInterval(() => void credits.refresh(), CODEX_REFRESH_INTERVAL_MS).unref()

    handle('credits:get', async ({ refresh }, { sender }) => {
      watch(sender)
      return refresh ? credits.refresh() : credits.get()
    })
    handle('schedule:list', (_request, { sender }) => {
      watch(sender)
      return scheduler.list()
    })
    handle('schedule:add', ({ sessionId, prompt, runAt }) => {
      scheduler.add({ sessionId, kind: 'prompt', prompt, runAt })
      return scheduler.list()
    })
    handle('schedule:armResume', async ({ sessionId }) => {
      // Seuil d'activité : pris avant la lecture du quota, sinon une saisie faite pendant l'attente passerait pour antérieure.
      const createdAt = Date.now()
      const session = db.prepare('SELECT agent, state, account FROM agent_sessions WHERE id = ?').get(sessionId) as
        { agent: CreditsAgent; state: AgentState; account: string | null } | undefined
      if (!session) throw new Error('Session inconnue.')
      if (!AVAILABLE_STATES.resume.includes(session.state))
        throw new Error(`La session est dans l’état « ${session.state} » : elle ne s’est pas arrêtée sur la limite.`)
      const known = await credits.forAccount(session.agent, session.account)
      if (known?.status !== 'known') throw new Error(unknownQuota(known))
      const until = exhaustedUntil(known)
      if (until === null)
        throw new Error('Aucune heure de renouvellement annoncée : le quota n’est pas épuisé ou reste inconnu.')
      if (until + RESUME_MARGIN_MS <= Date.now())
        throw new Error('Le renouvellement annoncé est déjà passé : actualisez le quota.')
      scheduler.add({ sessionId, kind: 'resume', prompt: RESUME_PROMPT, runAt: until + RESUME_MARGIN_MS, createdAt })
      return scheduler.list()
    })
    handle('schedule:cancel', ({ id }) => {
      scheduler.cancel(id)
      return scheduler.list()
    })
    handle('schedule:interrupt', async ({ id }) => {
      await scheduler.interrupt(id)
      return scheduler.list()
    })
    handle('away:summary', ({ since }) => activity.summary(since))

    // Rend la main quand toute lecture Codex en cours a vraiment fini (processus terminé).
    return {
      suspend: scheduler.suspend,
      resume: scheduler.resume,
      // Une session « terminée » ou « en erreur » a fini son tour : son exécution programmée en cours est close.
      onSessionState({ id, state }: Pick<AgentSession, 'id' | 'state'>) {
        if (state === 'done' || state === 'error') scheduler.finish(id, state)
      },
      async stop() {
        clearInterval(timer)
        scheduler.close()
        lifecycle.abort()
        await credits.idle()
      },
    }
  }

  return { credits, activity, start }
}

export type Automation = ReturnType<typeof createAutomation>

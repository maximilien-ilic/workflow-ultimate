import { performance } from 'node:perf_hooks'
import { agentLabel } from '../../../shared/agent-label'
import type { AgentSession } from '../../../shared/ipc'
import type { NtfySettings } from '../../../shared/settings'

const REQUEST_TIMEOUT_MS = 5_000
const MIN_SEND_INTERVAL_MS = 10_000
const MAX_PROJECT_LENGTH = 100
const messages = { waiting: 'attend une réponse', error: 'a terminé en erreur' }

type Alert = { state: keyof typeof messages; line: string; settings: NtfySettings }

const sameTarget = (a: NtfySettings, b?: NtfySettings) => a.url === b?.url && a.token === b.token

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

// Le titre d'un lot reflète les états réels : « 1 agent attend, 1 en erreur ».
function summary(alerts: Alert[]): string {
  const waiting = alerts.filter(({ state }) => state === 'waiting').length
  const failed = alerts.length - waiting
  if (!waiting) return `${failed} agents en erreur`
  const parts = [plural(waiting, 'agent attend', 'agents attendent')]
  if (failed) parts.push(`${failed} en erreur`)
  return parts.join(', ')
}

export function createNtfyPublisher(
  readSettings: () => NtfySettings | undefined,
  projectName: (cwd: string) => Promise<string>,
) {
  let lastSent = -Infinity
  let sending = false
  let timer: NodeJS.Timeout | undefined
  const pending: Alert[] = []
  // Change à chaque réglage enregistré : une alerte en cours de résolution ne survit pas à un changement.
  let generation = 0

  // Une seule notification par fenêtre : les alertes reçues entre-temps sont regroupées.
  const bodyOf = (alerts: Alert[]) =>
    alerts[0] && alerts.length === 1 ? alerts[0].line : `${summary(alerts)}\n${alerts.map(({ line }) => line).join('\n')}`

  async function flush(): Promise<void> {
    timer = undefined
    const settings = readSettings()
    // Une alerte reste destinée au réglage sous lequel elle est née.
    const alerts = pending.splice(0).filter(alert => sameTarget(alert.settings, settings))
    if (!alerts.length || !settings) return
    sending = true
    lastSent = performance.now()
    try {
      const response = await fetch(settings.url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: settings.token ? { Authorization: `Bearer ${settings.token}` } : undefined,
        body: bodyOf(alerts),
      })
      await response.body?.cancel()
      if (!response.ok) console.warn('Échec de l’envoi de la notification ntfy.')
    } catch {
      console.warn('Échec de l’envoi de la notification ntfy.')
    } finally {
      sending = false
      schedule()
    }
  }

  function schedule(): Promise<void> | undefined {
    if (sending || timer || !pending.length) return
    const wait = lastSent + MIN_SEND_INTERVAL_MS - performance.now()
    if (wait <= 0) return flush()
    timer = setTimeout(() => void flush(), wait)
    timer.unref()
  }

  function discardPending(): void {
    generation++
    pending.length = 0
  }

  async function publish({ agent, cwd }: Pick<AgentSession, 'agent' | 'cwd'>, state: keyof typeof messages): Promise<void> {
    const settings = readSettings()
    if (!settings) return discardPending()
    const born = generation
    const project = (await projectName(cwd)).replace(/[\r\n]/g, ' ').slice(0, MAX_PROJECT_LENGTH)
    // Le réglage a pu changer pendant la résolution du projet.
    if (born !== generation || !sameTarget(settings, readSettings())) return
    pending.push({ state, line: `${project} · ${agentLabel[agent]} · ${messages[state]}`, settings })
    await schedule()
  }

  return Object.assign(publish, { discardPending })
}

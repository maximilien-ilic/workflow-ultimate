import { performance } from 'node:perf_hooks'
import { agentLabel } from '../../../shared/agent-label'
import type { AgentSession } from '../../../shared/ipc'
import type { NtfySettings } from '../../../shared/settings'

const REQUEST_TIMEOUT_MS = 5_000
const MIN_SEND_INTERVAL_MS = 10_000
const MAX_PROJECT_LENGTH = 100
const messages = { waiting: 'attend une réponse', error: 'a terminé en erreur' }

export function createNtfyPublisher(
  readSettings: () => NtfySettings | undefined,
  projectName: (cwd: string) => Promise<string>,
) {
  let lastSent = -Infinity
  let sending = false
  let timer: NodeJS.Timeout | undefined
  const pending: string[] = []

  // Une seule notification par fenêtre : les alertes reçues entre-temps sont regroupées.
  const bodyOf = (alerts: string[]) =>
    alerts.length === 1 ? alerts[0] : `${alerts.length} agents attendent\n${alerts.join('\n')}`

  async function flush(): Promise<void> {
    timer = undefined
    const alerts = pending.splice(0)
    const settings = readSettings()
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

  return async ({ agent, cwd }: Pick<AgentSession, 'agent' | 'cwd'>, state: keyof typeof messages): Promise<void> => {
    const settings = readSettings()
    if (!settings) return
    const project = (await projectName(cwd)).replace(/[\r\n]/g, ' ').slice(0, MAX_PROJECT_LENGTH)
    // Le réglage a pu changer pendant la résolution du projet.
    const current = readSettings()
    if (settings.url !== current?.url || settings.token !== current.token) return
    pending.push(`${project} · ${agentLabel[agent]} · ${messages[state]}`)
    await schedule()
  }
}

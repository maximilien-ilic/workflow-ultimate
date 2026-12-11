import { useCallback, useEffect, useState } from 'react'
import type { AgentCredits } from '../../../shared/credits'
import type { AwaySummary, ScheduledPrompt } from '../../../shared/schedule'
import { automationErrorMessage } from './automation-format'

// Absence minimale avant de proposer un résumé au retour sur la fenêtre.
const AWAY_MIN_MS = 5 * 60_000

export function useAutomation() {
  const [credits, setCredits] = useState<AgentCredits[]>([])
  const [scheduled, setScheduled] = useState<ScheduledPrompt[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    const load = () =>
      void Promise.all([window.wu.invoke('credits:get', { refresh: false }), window.wu.invoke('schedule:list', {})]).then(
        ([nextCredits, nextScheduled]) => {
          setCredits(nextCredits)
          setScheduled(nextScheduled)
          setError('')
        },
        (cause: unknown) => setError(String(cause)),
      )
    load()
    return window.wu.onAutomationChanged(load)
  }, [])

  // Chaque action renvoie la liste à jour ; une erreur du main (heure passée…) est montrée telle quelle.
  const act = useCallback(async (run: () => Promise<ScheduledPrompt[]>) => {
    try {
      setScheduled(await run())
      setError('')
    } catch (cause) {
      setError(automationErrorMessage(cause))
    }
  }, [])
  const refreshCredits = useCallback(
    () => act(async () => {
      setCredits(await window.wu.invoke('credits:get', { refresh: true }))
      return window.wu.invoke('schedule:list', {})
    }),
    [act],
  )
  return {
    credits, scheduled, error, act, refreshCredits,
    add: async (sessionId: string, prompt: string, runAt: number) => {
      setScheduled(await window.wu.invoke('schedule:add', { sessionId, prompt, runAt }))
    },
    armResume: (sessionId: string) => act(() => window.wu.invoke('schedule:armResume', { sessionId })),
    cancel: (id: number) => act(() => window.wu.invoke('schedule:cancel', { id })),
    interrupt: (id: number) => act(() => window.wu.invoke('schedule:interrupt', { id })),
  }
}

// Résumé des événements locaux quand la fenêtre revient après une absence.
export function useAwaySummary() {
  const [summary, setSummary] = useState<AwaySummary | null>(null)
  useEffect(() => {
    let leftAt: number | null = null
    const blur = () => { leftAt = Date.now() }
    const focus = () => {
      const since = leftAt
      leftAt = null
      if (since === null || Date.now() - since < AWAY_MIN_MS) return
      void window.wu.invoke('away:summary', { since }).then(
        (next) => { if (next.items.length > 0) setSummary(next) },
        () => {},
      )
    }
    window.addEventListener('blur', blur)
    window.addEventListener('focus', focus)
    return () => {
      window.removeEventListener('blur', blur)
      window.removeEventListener('focus', focus)
    }
  }, [])
  return { summary, dismiss: () => setSummary(null) }
}

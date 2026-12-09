import { useCallback, useEffect, useState } from 'react'
import type { EveningReview, MorningBriefing } from '../../../shared/briefing'
import { automationErrorMessage } from './automation-format'

type Shown = { projectId: string; morning: MorningBriefing | null; evening: EveningReview | null; error: string }

// Briefing du matin du projet actif et bilan du soir à la demande. Un résultat n'est montré que pour son projet.
export function useBriefing(projectId: string | undefined) {
  const [state, setState] = useState<Shown | null>(null)
  const update = useCallback(
    (id: string, change: Partial<Shown>) =>
      setState((previous) => ({ morning: null, evening: null, error: '', ...(previous?.projectId === id && previous), ...change, projectId: id })),
    [],
  )
  useEffect(() => {
    if (!projectId) return
    let current = true
    void window.wu.invoke('briefing:morning', { projectId }).then(
      (morning) => { if (current) update(projectId, { morning }) },
      () => {},
    )
    return () => { current = false }
  }, [projectId, update])

  const shown = state?.projectId === projectId ? state : null
  return {
    morning: shown?.morning ?? null,
    evening: shown?.evening ?? null,
    error: shown?.error ?? '',
    acknowledge: async () => {
      if (!projectId) return
      try {
        await window.wu.invoke('briefing:acknowledge', { through: shown?.morning?.computedAt })
        update(projectId, { morning: null })
      } catch (cause) {
        update(projectId, { error: automationErrorMessage(cause) })
      }
    },
    review: async () => {
      if (!projectId) return
      try {
        update(projectId, { evening: await window.wu.invoke('briefing:evening', { projectId }), error: '' })
      } catch (cause) {
        update(projectId, { error: automationErrorMessage(cause) })
      }
    },
    writeEvening: async () => {
      if (!projectId) return
      try {
        update(projectId, { evening: await window.wu.invoke('briefing:writeEvening', { projectId }), error: '' })
      } catch (cause) {
        update(projectId, { error: automationErrorMessage(cause) })
      }
    },
    closeEvening: () => projectId && update(projectId, { evening: null }),
  }
}

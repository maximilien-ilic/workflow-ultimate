import { useCallback, useEffect, useState } from 'react'
import type { CodexModel } from '../../../shared/model-routing'
import { emptyModelRouting, type ModelRouting } from '../../../shared/routing-settings'

export function useRouting() {
  const [models, setModels] = useState<CodexModel[]>([])
  const [routing, setRouting] = useState<ModelRouting>(emptyModelRouting)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    // Sans liste ni réglages, le panneau reste utilisable avec la table par défaut.
    void window.wu.invoke('prompts:models', {}).then((list) => active && setModels(list)).catch(() => {})
    void window.wu.invoke('prompts:routing', {}).then((saved) => active && setRouting(saved)).catch(() => {})
    return () => { active = false }
  }, [])

  const save = useCallback(async (next: ModelRouting) => {
    setError('')
    try {
      setRouting(await window.wu.invoke('prompts:saveRouting', next))
    } catch (cause) {
      setError(`Enregistrement impossible : ${(cause as Error).message}`)
    }
  }, [])

  return { models, routing, save, error }
}

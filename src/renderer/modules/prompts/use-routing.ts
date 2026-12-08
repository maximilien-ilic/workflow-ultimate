import { useCallback, useEffect, useState } from 'react'
import { measuredCredits, type CodexModel, type Credits } from '../../../shared/model-routing'
import { emptyModelRouting, type ModelRouting, type ModelRoutingPatch } from '../../../shared/routing-settings'

export function useRouting() {
  const [models, setModels] = useState<CodexModel[]>([])
  const [routing, setRouting] = useState<ModelRouting>(emptyModelRouting)
  const [measured, setMeasured] = useState<Credits>({})
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    // Sans liste ni réglages, le panneau reste utilisable avec la table par défaut.
    void window.wu.invoke('prompts:models', {}).then((list) => active && setModels(list)).catch(() => {})
    void window.wu.invoke('prompts:routing', {}).then((saved) => active && setRouting(saved)).catch(() => {})
    void window.wu.invoke('credits:get', { refresh: false }).then((list) => active && setMeasured(measuredCredits(list))).catch(() => {})
    return () => { active = false }
  }, [])

  // `change` ne contient que le champ modifié : le main le fusionne dans la table enregistrée.
  const save = useCallback(async (change: ModelRoutingPatch) => {
    setError('')
    try {
      setRouting(await window.wu.invoke('prompts:patchRouting', change))
      return true
    } catch (cause) {
      setError(`Enregistrement impossible : ${(cause as Error).message}`)
      return false
    }
  }, [])

  return { models, routing, measured, save, error }
}

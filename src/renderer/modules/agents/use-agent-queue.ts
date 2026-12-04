import { useEffect, useState } from 'react'
import type { QueuedPrompt } from '../../../shared/ipc'

// File « quand il a fini » : relue à chaque changement annoncé par le main.
export function useAgentQueue(): { items: QueuedPrompt[]; error: string } {
  const [items, setItems] = useState<QueuedPrompt[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    const read = () => void window.wu.invoke('agentQueue:list', {}).then(
      (list) => { if (current) setItems(list) },
      (reason: unknown) => { if (current) setError(String(reason)) },
    )
    read()
    const stop = window.wu.onOrchestrationChanged((change) => {
      if (change.topic !== 'agentQueue') return
      setError(change.error ?? '')
      read()
    })
    return () => { current = false; stop() }
  }, [])
  return { items, error }
}

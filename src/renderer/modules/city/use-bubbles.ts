import { useEffect, useMemo, useState } from 'react'
import type { AgentBubble } from '../../../shared/ipc'

const warn = (error: unknown) => console.warn('Bulles indisponibles', error)

export function useBubbles() {
  const [bubbles, setBubbles] = useState<AgentBubble[]>([])
  useEffect(() => {
    void window.wu.invoke('bubbles:list', {}).then(setBubbles, warn)
  }, [])
  const bySession = useMemo(() => {
    const map = new Map<string, AgentBubble[]>()
    for (const bubble of bubbles) map.set(bubble.sessionId, [...(map.get(bubble.sessionId) ?? []), bubble])
    return map
  }, [bubbles])
  return {
    bySession,
    add: (draft: Omit<AgentBubble, 'id'>) => void window.wu.invoke('bubbles:add', draft).then(setBubbles, warn),
    remove: (id: number) => void window.wu.invoke('bubbles:remove', { id }).then(setBubbles, warn),
  }
}

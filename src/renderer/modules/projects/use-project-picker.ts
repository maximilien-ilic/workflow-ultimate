import { useCallback, useEffect, useRef, useState } from 'react'
import { registerCommand } from '../palette/commands'

export const projectPickActions = [
  { mode: 'repo', id: 'projects.add', title: 'Ajouter un dépôt…', keybinding: 'Ctrl+Alt+Shift+I' },
  { mode: 'scan', id: 'projects.scan', title: 'Scanner un dossier…', keybinding: 'Ctrl+Alt+Shift+F' },
] as const

export function useProjectPicker(refresh: () => Promise<void>) {
  const [pending, setPending] = useState(false)
  const [messages, setMessages] = useState<string[]>([])
  const [source, setSource] = useState<'sidebar' | 'atelier'>('sidebar')

  const picking = useRef(false)
  const pick = useCallback(async (mode: 'repo' | 'scan', origin: 'sidebar' | 'atelier') => {
    if (picking.current) return
    picking.current = true
    setSource(origin)
    setMessages([])
    setPending(true)
    try {
      const result = await window.wu.invoke('projects:pick', { mode })
      setMessages(result.rejected.map(({ path, reason }) => `${path} : ${reason}`))
      await refresh()
    } catch (cause) {
      setMessages([String(cause)])
    } finally {
      picking.current = false
      setPending(false)
    }
  }, [refresh])

  useEffect(() => {
    const unregister = projectPickActions.map((action) => registerCommand({
      ...action,
      run: () => void pick(action.mode, 'atelier'),
    }))
    return () => unregister.forEach((remove) => remove())
  }, [pick])

  return { pending, source, messages, pick }
}

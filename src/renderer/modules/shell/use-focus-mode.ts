import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { registerCommand } from '../palette/commands'
import { terminalStore } from '../terminals/terminal-store'

export const focusModeBinding = 'Ctrl+Shift+M'

function sendQuest(terminalId: string | null) {
  void window.wu.invoke('shell:focusQuest', { terminalId }).catch(console.error)
}

// Mode Focus : seul le terminal actif (la quête en cours) reste affiché. Le main retient les fins des autres
// quêtes tant que le mode dure. Échap sort du mode hors du terminal, où il reste transmis à l'agent.
export function useFocusMode({ canFocus, showAtelier }: { canFocus: boolean; showAtelier: () => void }): { focused: boolean; leave: () => void } {
  const [on, setOn] = useState(false)
  const quest = useSyncExternalStore(terminalStore.subscribe, terminalStore.activePane)
  const focused = on && canFocus && quest !== null
  // Le focus clavier revient au terminal actif : après Échap ou un clic, il serait resté sur le corps de la page.
  const leave = useCallback(() => {
    setOn(false)
    const pane = terminalStore.activePane()
    if (pane) terminalStore.showPane(pane)
  }, [])
  // Quitter l'Atelier ou fermer le dernier terminal met fin au mode (ajustement pendant le rendu).
  if (on && !focused) setOn(false)

  useEffect(() => registerCommand({
    id: 'shell.focus-mode',
    title: 'Mode Focus',
    keybinding: focusModeBinding,
    run() {
      const pane = terminalStore.activePane()
      if (on || !pane) return leave()
      showAtelier()
      terminalStore.showPane(pane)
      setOn(true)
    },
  }), [leave, on, showAtelier])

  useEffect(() => {
    if (focused) sendQuest(quest)
  }, [focused, quest])

  useEffect(() => {
    if (!focused) return
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) leave()
    }
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('keydown', escape)
      sendQuest(null)
    }
  }, [focused, leave])

  return { focused, leave }
}

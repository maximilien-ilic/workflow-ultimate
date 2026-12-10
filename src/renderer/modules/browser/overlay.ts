import { useSyncExternalStore } from 'react'
import type { BrowserEvent } from '../../../shared/ipc'

// Dialogues et menus de l'appli : la vue web native passerait par-dessus, on la masque tant qu'ils sont ouverts.
const OVERLAY_SELECTOR = 'dialog[open], :popover-open'

const overlayOpen = () => document.querySelector(OVERLAY_SELECTOR) !== null

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] })
  // L'ouverture d'un popover ne change aucun attribut.
  document.addEventListener('toggle', onChange, true)
  return () => {
    observer.disconnect()
    document.removeEventListener('toggle', onChange, true)
  }
}

export const useAppOverlayOpen = () => useSyncExternalStore(subscribe, overlayOpen)

// Raccourci tapé dans la page web : rejoué comme s'il avait été tapé dans l'appli.
export function replayKey({ key, code, control, alt, shift, meta }: Extract<BrowserEvent, { type: 'key' }>): void {
  const init = { key, code, ctrlKey: control, altKey: alt, shiftKey: shift, metaKey: meta, bubbles: true, cancelable: true }
  ;(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', init))
}

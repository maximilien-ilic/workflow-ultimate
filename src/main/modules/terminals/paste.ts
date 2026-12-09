export const PASTE_START = '\x1b[200~'
export const PASTE_END = '\x1b[201~'

// Contrôles C0, DEL et C1, sauf tabulation et saut de ligne : xterm lit U+009B comme CSI et U+009D comme OSC.
const CONTROL_CHARACTERS = /[^\P{Cc}\n\t]/gu

export const withoutControl = (text: string) => text.replace(CONTROL_CHARACTERS, '')

// Collage entouré de son délimiteur, puis Entrée : un seul envoi, sans séquence de contrôle venue du texte.
export const pastedPrompt = (text: string) => PASTE_START + withoutControl(text) + PASTE_END + '\r'

export type PasteState = { open: boolean; tail: string }

// Suit un collage livré au PTY. Le découpage IPC peut couper un délimiteur : on garde la fin de l'entrée précédente.
export function trackPaste(state: PasteState, data: string): void {
  const input = state.tail + data
  const start = input.lastIndexOf(PASTE_START)
  const end = input.lastIndexOf(PASTE_END)
  if (start !== end) state.open = start > end
  state.tail = input.slice(1 - PASTE_START.length)
}

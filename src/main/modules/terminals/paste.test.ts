import { describe, expect, it } from 'vitest'
import { PASTE_END, PASTE_START, pastedPrompt, trackPaste, type PasteState } from './paste'

describe('pastedPrompt', () => {
  it('entoure le texte du collage puis envoie Entrée, en gardant retours à la ligne et tabulations', () => {
    expect(pastedPrompt('a\nb\tc')).toBe(`${PASTE_START}a\nb\tc${PASTE_END}\r`)
  })

  it('neutralise ESC (donc un faux ESC[201~), DEL, C0 et C1', () => {
    expect(pastedPrompt('a\x1b[201~b\x9bc\x9dd\x7fe\x07f\rg\x80\x9f')).toBe(`${PASTE_START}a[201~bcdefg${PASTE_END}\r`)
  })
})

describe('trackPaste', () => {
  const fresh = (): PasteState => ({ open: false, tail: '' })

  it('ouvre puis ferme le collage', () => {
    const state = fresh()
    trackPaste(state, `${PASTE_START}texte`)
    expect(state.open).toBe(true)
    trackPaste(state, PASTE_END)
    expect(state.open).toBe(false)
  })

  it('reconnaît un délimiteur coupé entre deux écritures', () => {
    const state = fresh()
    trackPaste(state, '\x1b[20')
    trackPaste(state, '0~texte')
    expect(state.open).toBe(true)
  })
})

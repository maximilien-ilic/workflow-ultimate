import { describe, expect, it } from 'vitest'
import { lastAgentState } from './agent-state-osc'
import { OUTPUT_TAIL_CHARS } from './trust-screen'

const idle = '\x1b]7501;state=idle:app=codex\x1b\\'
const trust = '\x1b]7501;state=blocked:app=codex:kind=permission:id=startup/trust\x1b\\'

describe('lastAgentState', () => {
  it('lit l’état annoncé par l’agent, terminé par ST ou BEL', () => {
    expect(lastAgentState(idle)).toBe('idle')
    expect(lastAgentState(trust)).toBe('blocked')
    expect(lastAgentState('\x1b]7501;state=idle:app=codex\x07')).toBe('idle')
  })

  it('garde le dernier état d’une sortie qui en contient plusieurs', () => {
    expect(lastAgentState(`écran ${trust} puis ${idle} fin`)).toBe('idle')
  })

  it('ignore une séquence incomplète, une autre séquence et le texte ordinaire', () => {
    expect(lastAgentState('\x1b]7501;state=id')).toBeUndefined()
    expect(lastAgentState('\x1b]7501;?\x1b\\')).toBeUndefined()
    expect(lastAgentState('\x1b]0;titre\x07 state=idle')).toBeUndefined()
  })

  it('la fin gardée entre deux morceaux suffit pour reconnaître une séquence coupée', () => {
    const whole = `${'x'.repeat(500)}${trust}`
    const cut = whole.length - 20
    const tail = whole.slice(0, cut).slice(-OUTPUT_TAIL_CHARS)
    expect(lastAgentState(tail + whole.slice(cut))).toBe('blocked')
  })
})

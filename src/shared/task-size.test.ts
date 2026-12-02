import { describe, expect, it } from 'vitest'
import { evaluateTask, MAX_EVALUATED_LENGTH } from './task-size'

describe('evaluateTask', () => {
  it('classe une demande courte sans risque en petite tâche', () => {
    expect(evaluateTask({ text: 'Corrige une faute dans le README' })).toEqual({
      size: 'small',
      reasons: ['changement simple'],
    })
  })

  it('explique une demande courte sans signal', () => {
    expect(evaluateTask({ text: 'Bonjour' })).toEqual({ size: 'small', reasons: [] })
  })

  it('compte les critères, les contextes et la longueur', () => {
    const text = `${'x'.repeat(430)}\n- un\n- deux\n- trois @a.ts @b.ts @c.ts`
    const { size, reasons } = evaluateTask({ text })
    expect(reasons).toEqual(['demande longue', '3 critères', '3 contextes'])
    expect(size).toBe('large')
  })

  it('détecte la conception et le risque élevé', () => {
    const { size, reasons } = evaluateTask({ text: 'Refonte de l’architecture : migration sans perte de données' })
    expect(reasons).toEqual(['conception', 'risque élevé'])
    expect(size).toBe('large')
  })

  it('atteint critique en cumulant les signaux', () => {
    const text = `Implémente une refonte de l’architecture avec sécurité\n${'x'.repeat(430)}\n- a\n- b\n- c`
    expect(evaluateTask({ text }).size).toBe('critical')
  })

  it('tient compte du label size: du ticket', () => {
    expect(evaluateTask({ text: 'Bonjour', labels: ['size:L'] })).toEqual({
      size: 'medium',
      reasons: ['ticket size:L'],
    })
    expect(evaluateTask({ text: 'Bonjour', labels: ['size:S'] }).size).toBe('small')
  })

  it('ignore les labels inconnus', () => {
    expect(evaluateTask({ text: 'Bonjour', labels: ['bug', 'size:XL'] }).reasons).toEqual([])
  })

  it('borne le texte analysé', () => {
    const text = `${'x'.repeat(MAX_EVALUATED_LENGTH)}\n${'- a\n'.repeat(50)}`
    expect(evaluateTask({ text }).reasons).toEqual(['demande longue'])
  })
})

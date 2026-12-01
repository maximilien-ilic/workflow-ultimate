import { describe, expect, it } from 'vitest'
import { advanceParticle, createParticles, particleCount, particleLook, resolveEffect, type DriftEffect } from './effect-model'

const drifting: DriftEffect[] = ['petals', 'embers', 'bubbles', 'leaves']

describe('choix de l’effet', () => {
  it.each([
    ['auto', 'auto', 'petals', true, 'petals'],
    ['auto', 'auto', undefined, true, 'snow'],
    ['auto', 'auto', undefined, false, 'none'],
    ['auto', 'auto', 'none', true, 'none'],
    ['auto', 'always', 'petals', false, 'snow'],
    ['auto', 'never', undefined, true, 'none'],
    ['auto', 'never', 'snow', true, 'none'],
    ['auto', 'never', 'rain', true, 'rain'],
    ['none', 'always', 'rain', true, 'none'],
    ['snow', 'never', 'rain', false, 'snow'],
  ] as const)('effet %s, neige %s, thème %s, saison %s : %s', (effect, snow, themeEffect, inSeason, expected) => {
    expect(resolveEffect({ effect, snow }, themeEffect, inSeason)).toBe(expected)
  })
})

describe('particules', () => {
  it('suit l’intensité et garde au moins une particule', () => {
    expect(particleCount(100)).toBeGreaterThan(particleCount(50))
    expect(particleCount(0)).toBeGreaterThan(0)
    expect(createParticles(particleCount(100))).toHaveLength(particleCount(100))
  })

  it.each(drifting)('garde %s dans l’écran', (effect) => {
    for (const particle of createParticles(20)) {
      const visited: number[] = []
      for (let step = 0; step < 2000; step++) {
        advanceParticle(particle, effect, 0.1, 1)
        visited.push(particle.x, particle.y)
      }
      expect(Math.min(...visited)).toBeGreaterThanOrEqual(-0.1)
      expect(Math.max(...visited)).toBeLessThanOrEqual(1.1)
    }
  })

  it.each([['petals', 1], ['leaves', 1], ['embers', -1], ['bubbles', -1]] as const)(
    'fait tomber ou monter %s', (effect, direction) => {
      const [particle] = createParticles(1)
      particle!.y = 0.5
      advanceParticle(particle!, effect, 0.1, 0)
      expect(Math.sign(particle!.y - 0.5)).toBe(direction)
    },
  )

  it.each([...drifting, 'stars'] as const)('borne l’opacité et la taille de %s', (effect) => {
    for (const particle of createParticles(50)) {
      for (let seconds = 0; seconds < 10; seconds += 0.3) {
        const { size, alpha } = particleLook(particle, effect, seconds)
        expect(size).toBeGreaterThan(0)
        expect(alpha).toBeGreaterThanOrEqual(0)
        expect(alpha).toBeLessThanOrEqual(1)
      }
    }
  })
})

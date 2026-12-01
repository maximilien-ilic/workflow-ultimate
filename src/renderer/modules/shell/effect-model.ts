import type { Appearance, Effect } from '../../../shared/appearance-settings'

const maxParticles = 160
const fullCircle = 2 * Math.PI
const topEdge = -0.06
const bottomEdge = 1.05
const sideEdge = 0.04
// Décalage irrationnel approché : une particule qui revient n’emprunte pas la même colonne.
const reentryShift = 0.37

export type DriftEffect = 'petals' | 'embers' | 'bubbles' | 'leaves'
export type Particle = { x: number; y: number; depth: number; phase: number; pace: number; variant: number }
export type ParticleLook = { size: number; alpha: number; rotation: number; flip: number }

const drift: Record<DriftEffect, { speed: number; depthSpeed: number; rises: boolean }> = {
  petals: { speed: 0.035, depthSpeed: 0.035, rises: false },
  leaves: { speed: 0.05, depthSpeed: 0.05, rises: false },
  embers: { speed: 0.05, depthSpeed: 0.07, rises: true },
  bubbles: { speed: 0.03, depthSpeed: 0.05, rises: true },
}

export function resolveEffect(
  { effect, snow }: Pick<Required<Appearance>, 'effect' | 'snow'>, themeEffect: Effect | undefined, inSeason: boolean,
): Effect {
  if (effect !== 'auto') return effect
  if (snow === 'always') return 'snow'
  const fallback: Effect = inSeason ? 'snow' : 'none'
  const chosen = themeEffect ?? fallback
  return chosen === 'snow' && snow === 'never' ? 'none' : chosen
}

export const particleCount = (intensity: number) => Math.max(1, Math.round(maxParticles * intensity / 100))

export function createParticles(count: number): Particle[] {
  return Array.from({ length: count }, () => ({
    x: Math.random(), y: Math.random(), depth: Math.random(), phase: Math.random() * fullCircle,
    pace: 0.7 + Math.random() * 0.6, variant: Math.random() < 0.5 ? 0 : 1,
  }))
}

export function advanceParticle(particle: Particle, effect: DriftEffect, elapsed: number, wind: number) {
  const { speed, depthSpeed, rises } = drift[effect]
  const direction = rises ? -1 : 1
  const windage = rises ? 0.4 : 1
  particle.phase += elapsed * particle.pace
  particle.y += direction * (speed + particle.depth * depthSpeed) * particle.pace * elapsed
  particle.x += (wind * (0.006 + particle.depth * 0.022) + Math.sin(particle.phase) * 0.012) * windage * elapsed
  if (particle.y > bottomEdge) reenter(particle, topEdge)
  if (particle.y < topEdge) reenter(particle, bottomEdge)
  if (particle.x > 1 + sideEdge) particle.x = -sideEdge
  if (particle.x < -sideEdge) particle.x = 1 + sideEdge
}

function reenter(particle: Particle, y: number) {
  particle.y = y
  particle.x = (particle.x + reentryShift) % 1
}

// Tailles exprimées dans le repère du canvas des effets.
export function particleLook({ y, depth, phase, pace }: Particle, effect: DriftEffect | 'stars', seconds: number): ParticleLook {
  const still = { rotation: 0, flip: 1 }
  if (effect === 'stars') {
    const twinkle = 0.55 + 0.45 * Math.sin(seconds * (0.6 + pace * 1.4) + phase)
    return { ...still, size: 1 + depth ** 2 * 4.5, alpha: (0.25 + depth * 0.75) * twinkle }
  }
  if (effect === 'embers') {
    const flicker = 0.6 + 0.4 * Math.sin(phase * 7)
    const fade = Math.min(1, Math.max(0, y * 1.6))
    return { ...still, size: 1.5 + depth * 5, alpha: (0.3 + depth * 0.7) * flicker * fade }
  }
  if (effect === 'bubbles') return { ...still, size: 2.5 + depth ** 2 * 12, alpha: 0.25 + depth * 0.5 }
  return { size: 4 + depth * 7.5, alpha: 0.35 + depth * 0.6, rotation: phase * 1.3, flip: Math.cos(phase * 1.7) }
}

export function advanceRain(particle: Particle, elapsed: number, wind: number) {
  particle.y += (0.75 + particle.depth) * elapsed
  particle.x = (particle.x + wind * 0.02 * elapsed + 1) % 1
  if (particle.y > bottomEdge) reenter(particle, topEdge)
}

import { describe, expect, it } from 'vitest'
import { destination, layoutCity, speciesFor } from './placement'

describe('placement dans la ville', () => {
  it('garde une espèce par identifiant de session, même si les autres sessions changent', () => {
    expect(speciesFor('session-A')).toBe(speciesFor('session-A'))
    expect(new Set(Array.from({ length: 20 }, (_, i) => speciesFor(`session-${i}`))).size).toBe(5)
  })

  it('construit un site par worktree distinct et conserve les angles de la maquette pour trois sites', () => {
    const layout = layoutCity(['c', 'a', 'b', 'a'])
    expect([...layout.sites.keys()]).toEqual(['a', 'b', 'c'])
    expect(layout.sites.get('a')?.angle).toBe(Math.PI / 4)
    expect(layout.sites.get('b')?.angle).toBe(-Math.PI / 4)
    expect(layout.sites.get('c')?.angle).toBe((-3 * Math.PI) / 4)
    expect(layoutCity(['b', 'c', 'a'])).toEqual(layout)
  })

  it('espace les chantiers et les bâtiments même quand la ville grandit', () => {
    const layout = layoutCity(Array.from({ length: 30 }, (_, i) => String(i)))
    const buildings = [...layout.sites.values(), ...Object.values(layout.landmarks)]
    for (const [i, a] of buildings.entries()) {
      for (const b of buildings.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(5.5)
      }
    }
  })

  it('prend l’état réel et le chantier de la session pour choisir sa destination', () => {
    const layout = layoutCity(['a', 'b'])
    expect(destination(layout, 'working', 'b')).toBe(layout.sites.get('b'))
    expect(destination(layout, 'error', 'a')).toBe(layout.sites.get('a'))
    expect(destination(layout, 'waiting', 'a')).toBe(layout.landmarks.square)
    expect(destination(layout, 'done', 'a')).toBe(layout.landmarks.inn)
    expect(destination(layout, 'starting', 'a')).toBe(layout.sites.get('a'))
    expect(destination(layout, 'working', 'removed')).toBe(layout.landmarks.square)
  })
})

import { describe, expect, it } from 'vitest'
import type { MigrationRow } from '../../../shared/ipc'
import { createPlanStore, PLAN_TTL_MS, selectRows } from './restructure-plans'

const rows: MigrationRow[] = [
  { oldPath: 'a.md', newPath: 'docs/a.md', role: 'product', referrers: [] },
  { oldPath: 'b.md', newPath: 'docs/b.md', role: 'product', referrers: [] },
]
const analysed = { projectId: 'p1', baseRevision: 'a'.repeat(40), rows }

describe('createPlanStore', () => {
  it('rend la carte analysée sous un identifiant opaque, une seule fois', () => {
    const store = createPlanStore()
    const id = store.save(analysed)
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    expect(store.take(id, 'p1')).toEqual(analysed)
    expect(() => store.take(id, 'p1')).toThrow(/relancez l’analyse/)
  })

  it('refuse un identifiant inconnu, sans analyse préalable', () => {
    expect(() => createPlanStore().take('00000000-0000-4000-8000-000000000000', 'p1')).toThrow(/relancez l’analyse/)
  })

  it('refuse l’analyse d’un autre projet', () => {
    const store = createPlanStore()
    expect(() => store.take(store.save(analysed), 'p2')).toThrow(/relancez l’analyse/)
  })

  it('refuse une analyse expirée', () => {
    let clock = 0
    const store = createPlanStore(() => clock)
    const id = store.save(analysed)
    clock = PLAN_TTL_MS
    expect(() => store.take(id, 'p1')).toThrow(/relancez l’analyse/)
  })

  it('borne le nombre d’analyses gardées en mémoire : la plus ancienne part', () => {
    const store = createPlanStore()
    const first = store.save(analysed)
    for (let index = 0; index < 20; index++) store.save(analysed)
    expect(() => store.take(first, 'p1')).toThrow(/relancez l’analyse/)
  })
})

describe('selectRows', () => {
  it('ne garde que les lignes choisies, dans l’ordre de la carte', () => {
    expect(selectRows(rows, [1])).toEqual([rows[1]])
    expect(selectRows(rows, [1, 0])).toEqual(rows)
  })

  it.each([
    ['un index hors de la carte', [2]],
    ['un index négatif', [-1]],
    ['un index décimal', [0.5]],
    ['un index en double', [0, 0]],
    ['une sélection vide', []],
  ])('refuse %s', (_, indexes) => {
    expect(() => selectRows(rows, indexes)).toThrow(/Sélection invalide/)
  })
})

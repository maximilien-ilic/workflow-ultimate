import { expect, it } from 'vitest'
import { mergeModelRouting, modelRoutingPatchSchema, modelRoutingSchema } from './routing-settings'
import { decodeSettings } from './settings'

const routing = {
  routes: { codex: { large: { model: 'gpt-6.2-astra', effort: 'high' } } },
  credits: { codex: 'out' },
}

it('accepte des choix et des crédits partiels et complète les valeurs absentes', () => {
  expect(modelRoutingSchema.parse({})).toEqual({ routes: {}, credits: {} })
  expect(modelRoutingSchema.parse(routing)).toEqual(routing)
})

it.each([
  { routes: { codex: { huge: { model: 'a', effort: 'low' } } } },
  { routes: { codex: { small: { model: '--x', effort: 'low' } } } },
  { routes: { codex: { small: { model: 'a', effort: 'ultra' } } } },
  { routes: { gemini: {} } },
  { credits: { codex: 'rich' } },
])('refuse %j', (invalid) => {
  expect(modelRoutingSchema.safeParse(invalid).success).toBe(false)
})

it('relit les réglages sans choix, avec choix, et ignore un choix illisible', () => {
  expect(decodeSettings({}).modelRouting).toBeUndefined()
  expect(decodeSettings({ modelRouting: routing }).modelRouting).toEqual(routing)
  expect(decodeSettings({ modelRouting: { credits: { codex: 1 } } }).modelRouting).toBeUndefined()
})

it('fusionne des modifications distinctes sans effacer le reste de la table', () => {
  const saved = modelRoutingSchema.parse(routing)
  const route = { model: null, effort: 'low' } as const
  const merged = mergeModelRouting(
    mergeModelRouting(saved, modelRoutingSchema.parse({ routes: { codex: { small: route } } })),
    modelRoutingSchema.parse({ credits: { 'claude-code': 'low' } }),
  )
  expect(merged).toEqual({
    routes: { codex: { large: routing.routes.codex.large, small: route } },
    credits: { codex: 'out', 'claude-code': 'low' },
  })
  expect(mergeModelRouting(saved, modelRoutingSchema.parse({ credits: { codex: 'ok' } })).credits).toEqual({ codex: 'ok' })
})

it('initialise un choix partiel puis conserve le champ enregistré lors des modifications suivantes', () => {
  const effort = modelRoutingPatchSchema.parse({ routes: { codex: { large: { effort: 'max', initialModel: 'astra' } } } })
  const model = modelRoutingPatchSchema.parse({ routes: { codex: { large: { model: null, initialEffort: 'high' } } } })
  const initial = mergeModelRouting(modelRoutingSchema.parse({}), effort)
  expect(initial.routes.codex?.['large']).toEqual({ model: 'astra', effort: 'max' })
  const withoutModel = mergeModelRouting(initial, model)
  expect(withoutModel.routes.codex?.['large']).toEqual({ model: null, effort: 'max' })
  expect(mergeModelRouting(withoutModel, effort).routes.codex?.['large']).toEqual({ model: null, effort: 'max' })
})

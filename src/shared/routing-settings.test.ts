import { expect, it } from 'vitest'
import { modelRoutingSchema } from './routing-settings'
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

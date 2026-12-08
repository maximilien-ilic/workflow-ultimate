import { describe, expect, it } from 'vitest'
import { creditSuggestion, defaultRoute, effectiveCredits, measuredCredits, routeFor, staleModel, toLaunchChoice, type CodexModel } from './model-routing'

const listed = (...names: string[]): CodexModel[] =>
  names.map((model, index) => ({ model, isDefault: index === 0 }))

describe('table par défaut de Claude Code', () => {
  it('suit la taille de la tâche', () => {
    expect(defaultRoute('claude-code', 'small', [])).toEqual({ model: 'sonnet', effort: 'low' })
    expect(defaultRoute('claude-code', 'medium', [])).toEqual({ model: 'sonnet', effort: 'high' })
    expect(defaultRoute('claude-code', 'large', [])).toEqual({ model: 'opus', effort: 'high' })
    expect(defaultRoute('claude-code', 'critical', [])).toEqual({ model: 'opus', effort: 'xhigh' })
  })
})

describe('table par défaut de Codex', () => {
  const models = listed('gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6-astra', 'gpt-6-luna', 'gpt-6.1-luna')

  it('choisit la dernière version de chaque famille listée', () => {
    expect(defaultRoute('codex', 'small', models)).toEqual({ model: 'gpt-6.1-luna', effort: 'medium' })
    expect(defaultRoute('codex', 'medium', models)).toEqual({ model: 'gpt-6.2-sol', effort: 'medium' })
    expect(defaultRoute('codex', 'large', models)).toEqual({ model: 'gpt-6.2-astra', effort: 'high' })
    expect(defaultRoute('codex', 'critical', models)).toEqual({ model: 'gpt-6.2-astra', effort: 'xhigh' })
  })

  it('compare les versions comme des nombres', () => {
    const route = defaultRoute('codex', 'small', listed('gpt-6.9-luna', 'gpt-6.10-luna'))
    expect(route.model).toBe('gpt-6.10-luna')
  })

  it('retombe sur le modèle par défaut quand la famille n’existe pas', () => {
    expect(defaultRoute('codex', 'large', listed('gpt-7-sol', 'gpt-7-luna')).model).toBe('gpt-7-sol')
  })

  it('n’invente aucun nom quand la liste est indisponible', () => {
    expect(defaultRoute('codex', 'large', [])).toEqual({ model: null, effort: 'high' })
  })
})

describe('routeFor', () => {
  it('préfère le choix enregistré à la table par défaut', () => {
    const overrides = { 'claude-code': { small: { model: 'opus', effort: 'max' as const } } }
    expect(routeFor('claude-code', 'small', overrides, [])).toEqual({ model: 'opus', effort: 'max' })
    expect(routeFor('claude-code', 'medium', overrides, [])).toEqual({ model: 'sonnet', effort: 'high' })
  })
})

describe('préférence Codex mémorisée absente de la liste', () => {
  const overrides = { codex: { large: { model: 'gpt-5-retired', effort: 'max' as const } } }
  const models = listed('gpt-6.2-sol', 'gpt-6.2-astra')

  it('revient à la table par défaut et signale le modèle obsolète', () => {
    expect(staleModel('codex', 'large', overrides, models)).toBe('gpt-5-retired')
    expect(routeFor('codex', 'large', overrides, models)).toEqual({ model: 'gpt-6.2-astra', effort: 'high' })
  })

  it('garde la préférence quand le modèle est listé', () => {
    const current = { codex: { large: { model: 'gpt-6.2-sol', effort: 'max' as const } } }
    expect(staleModel('codex', 'large', current, models)).toBeNull()
    expect(routeFor('codex', 'large', current, models)).toEqual({ model: 'gpt-6.2-sol', effort: 'max' })
  })

  it('ne propose pas la préférence tant que le catalogue n’a pas confirmé le modèle', () => {
    expect(staleModel('codex', 'large', overrides, [])).toBe('gpt-5-retired')
    expect(routeFor('codex', 'large', overrides, [])).toEqual({ model: null, effort: 'high' })
  })

  it('garde un choix sans modèle précis, même sans catalogue', () => {
    const effortOnly = { codex: { large: { model: null, effort: 'max' as const } } }
    expect(staleModel('codex', 'large', effortOnly, [])).toBeNull()
    expect(routeFor('codex', 'large', effortOnly, [])).toEqual({ model: null, effort: 'max' })
  })

  it('ne vérifie pas les alias de Claude Code dans la liste de Codex', () => {
    const claude = { 'claude-code': { small: { model: 'opus', effort: 'low' as const } } }
    expect(staleModel('claude-code', 'small', claude, models)).toBeNull()
  })
})

describe('creditSuggestion', () => {
  it('propose l’autre agent quand celui-ci est à court', () => {
    expect(creditSuggestion('codex', 'large', { codex: 'out' })).toEqual({
      agent: 'claude-code',
      size: 'large',
      reason: 'Codex est à court de crédits, Claude Code est proposé',
    })
  })

  it('ne propose rien quand les deux agents sont à court', () => {
    expect(creditSuggestion('codex', 'large', { codex: 'out', 'claude-code': 'out' })).toBeNull()
  })

  it('propose un cran plus bas quand les crédits sont bas', () => {
    expect(creditSuggestion('claude-code', 'critical', { 'claude-code': 'low' })).toEqual({
      agent: 'claude-code',
      size: 'large',
      reason: 'Crédits de Claude Code bas : un cran plus bas est proposé',
    })
  })

  it('ne propose rien pour une petite tâche ou des crédits connus suffisants', () => {
    expect(creditSuggestion('claude-code', 'small', { 'claude-code': 'low' })).toBeNull()
    expect(creditSuggestion('claude-code', 'large', {})).toBeNull()
  })
})

describe('toLaunchChoice', () => {
  it('omet le modèle quand le CLI choisit le sien', () => {
    expect(toLaunchChoice({ model: null, effort: 'high' }, 'large')).toEqual({ effort: 'high', size: 'large' })
    expect(toLaunchChoice({ model: 'opus', effort: 'high' }, 'large')).toEqual({
      model: 'opus', effort: 'high', size: 'large',
    })
  })
})

describe('measuredCredits', () => {
  const window = (usedPercent: number) => ({ usedPercent, resetsAt: null, windowMinutes: 300 })
  it('traduit le niveau mesuré et ignore les mesures inconnues ou vides', () => {
    expect(measuredCredits([
      { agent: 'codex', status: 'known', windows: [window(10), window(100)], checkedAt: 1 },
      { agent: 'claude-code', status: 'unknown', reason: 'absent', checkedAt: null },
    ])).toEqual({ codex: 'out' })
    expect(measuredCredits([{ agent: 'codex', status: 'known', windows: [window(85)], checkedAt: 1 }])).toEqual({ codex: 'low' })
    expect(measuredCredits([{ agent: 'codex', status: 'known', windows: [], checkedAt: 1 }])).toEqual({})
  })
})

describe('effectiveCredits', () => {
  it('laisse la mesure l’emporter sur une ancienne déclaration, et le choix du panneau sur les deux', () => {
    expect(effectiveCredits({ codex: 'ok' }, { codex: 'out' }, {})).toEqual({ codex: 'out' })
    expect(effectiveCredits({ codex: 'out' }, { codex: 'ok' }, {})).toEqual({ codex: 'ok' })
    expect(effectiveCredits({ codex: 'out' }, {}, {})).toEqual({ codex: 'out' })
    expect(effectiveCredits({}, { codex: 'out' }, { codex: 'low' })).toEqual({ codex: 'low' })
  })
})

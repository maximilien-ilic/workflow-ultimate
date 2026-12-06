import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const builderConfig = readFileSync('electron-builder.yml', 'utf8')
const expectedActions = [
  ['NewAgent', 'Nouvel agent', 'agents.quick-launch'],
  ['Overview', "Vue d'ensemble", 'agents.overview'],
] as const

describe('actions du lanceur .desktop', () => {
  it('liste les actions dans l’entrée du lanceur', () => {
    expect(builderConfig).toMatch(/Actions: Show;NewAgent;Overview;/)
  })

  it.each(expectedActions)('%s appelle l’instance unique avec --action', (key, name, action) => {
    expect(builderConfig).toContain(`      ${key}:\n        Name: ${name}\n        Exec: workflow-ultimate --action ${action}\n`)
  })
})

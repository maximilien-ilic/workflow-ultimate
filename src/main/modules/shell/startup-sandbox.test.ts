import { describe, expect, it } from 'vitest'
import { startupSandboxError } from './startup-sandbox'

describe('startupSandboxError', () => {
  it('explique le refus quand le sandbox est désactivé dans une version empaquetée', () => {
    const message = startupSandboxError(true, true)

    expect(message).toContain('--no-sandbox')
    expect(message).toContain('espaces de noms utilisateur')
  })

  it('autorise le démarrage empaqueté avec le sandbox', () => {
    expect(startupSandboxError(true, false)).toBeUndefined()
  })

  it('autorise les tests Electron de la version non empaquetée', () => {
    expect(startupSandboxError(false, true)).toBeUndefined()
  })
})

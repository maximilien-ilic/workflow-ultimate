import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assertNotRestoring, assertWorktreeIdle, canonicalPath, isRestoring, whileRestoring } from './worktree-busy'

it('refuse un lancement d’agent pendant la restauration du worktree, puis le réautorise', async () => {
  expect(() => assertNotRestoring('/repo')).not.toThrow()
  await whileRestoring('/repo', async () => {
    expect(isRestoring('/repo')).toBe(true)
    expect(() => assertNotRestoring('/repo')).toThrow('restauré')
    expect(() => assertNotRestoring('/autre')).not.toThrow()
  })
  expect(() => assertNotRestoring('/repo')).not.toThrow()
})

it('libère le worktree même si la restauration échoue', async () => {
  await expect(whileRestoring('/repo', () => Promise.reject(new Error('échec')))).rejects.toThrow('échec')
  expect(isRestoring('/repo')).toBe(false)
})

describe('assertWorktreeIdle', () => {
  const idle = { hasActiveTurn: () => false, hasOpenTerminal: () => false }

  it('laisse passer un worktree sans activité', () => {
    expect(() => assertWorktreeIdle('/repo', idle)).not.toThrow()
  })

  it('refuse un worktree où un agent est en cours de tour', () => {
    const activity = { ...idle, hasActiveTurn: (path: string) => path === '/repo' }
    expect(() => assertWorktreeIdle('/repo', activity)).toThrow('Un agent travaille dans ce worktree')
    expect(() => assertWorktreeIdle('/autre', activity)).not.toThrow()
  })

  it('refuse un worktree où un terminal est ouvert', () => {
    const activity = { ...idle, hasOpenTerminal: (path: string) => path === '/repo' }
    expect(() => assertWorktreeIdle('/repo', activity)).toThrow('Un terminal est ouvert dans ce worktree')
  })

  it('refuse un worktree en cours de restauration', async () => {
    await whileRestoring('/repo', async () => {
      expect(() => assertWorktreeIdle('/repo', idle)).toThrow('restauré')
    })
  })
})

describe('canonicalPath', () => {
  it('résout un lien symbolique, et retombe sur le chemin normalisé quand il n’existe plus', ({ onTestFinished }) => {
    const root = mkdtempSync(join(tmpdir(), 'wu-busy-'))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    symlinkSync(root, join(root, 'lien'))
    expect(canonicalPath(join(root, 'lien'))).toBe(canonicalPath(root))
    expect(canonicalPath('/absent/wt/../tache/')).toBe('/absent/tache')
  })

  it('voit une restauration lancée par un lien symbolique vers le worktree', async ({ onTestFinished }) => {
    const root = mkdtempSync(join(tmpdir(), 'wu-busy-'))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const link = join(root, 'lien')
    symlinkSync(root, link)
    await whileRestoring(link, async () => {
      expect(isRestoring(root)).toBe(true)
      expect(() => assertNotRestoring(root + '/.')).toThrow('restauré')
    })
  })
})

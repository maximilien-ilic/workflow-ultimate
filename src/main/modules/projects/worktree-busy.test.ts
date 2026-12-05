import { expect, it } from 'vitest'
import { assertNotRestoring, isRestoring, whileRestoring } from './worktree-busy'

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

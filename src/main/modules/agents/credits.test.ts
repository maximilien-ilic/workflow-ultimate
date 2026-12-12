import { expect, it, vi } from 'vitest'
import type { QuotaWindow } from '../../../shared/credits'
import { createCredits } from './credits'

const windows: QuotaWindow[] = [{ usedPercent: 20, resetsAt: 5_000, windowMinutes: 300 }]
const find = (credits: ReturnType<typeof createCredits>, agent: string) => credits.get().find((c) => c.agent === agent)

it('affiche inconnu tant que rien n’a été lu', () => {
  const credits = createCredits({ readCodex: vi.fn() })
  expect(credits.get().map(({ agent, status }) => [agent, status])).toEqual([['claude-code', 'unknown'], ['codex', 'unknown']])
})

it('lit le quota Codex et prévient du changement', async () => {
  const onChange = vi.fn()
  const credits = createCredits({ readCodex: async () => windows, now: () => 7, onChange })
  await credits.refresh()
  expect(find(credits, 'codex')).toEqual({ agent: 'codex', status: 'known', windows, checkedAt: 7 })
  expect(onChange).toHaveBeenCalled()
})

it('replie sur inconnu avec la raison quand Codex échoue, sans propager l’erreur', async () => {
  const credits = createCredits({ readCodex: async () => { throw new Error('méthode inconnue') } })
  await credits.refresh()
  expect(find(credits, 'codex')).toMatchObject({ status: 'unknown', reason: expect.stringContaining('méthode inconnue') })
})

it('partage une seule lecture entre appels simultanés', async () => {
  const readCodex = vi.fn(async () => windows)
  const credits = createCredits({ readCodex })
  await Promise.all([credits.refresh(), credits.refresh()])
  expect(readCodex).toHaveBeenCalledTimes(1)
  await credits.refresh()
  expect(readCodex).toHaveBeenCalledTimes(2)
})

it('Claude : prend les limites reçues, et signale la barre d’état de l’utilisateur seulement sans donnée', () => {
  const credits = createCredits({ readCodex: vi.fn(), now: () => 9 })
  credits.claudeStatusLineIsUsers()
  expect(find(credits, 'claude-code')).toMatchObject({ status: 'unknown', reason: expect.stringContaining('conservée') })
  credits.reportClaude(windows)
  credits.claudeStatusLineIsUsers()
  expect(find(credits, 'claude-code')).toEqual({ agent: 'claude-code', status: 'known', windows, checkedAt: 9 })
})

it('garde le quota Claude de chaque compte à part, compte par défaut compris', async () => {
  const other: QuotaWindow[] = [{ usedPercent: 100, resetsAt: 9_000, windowMinutes: 300 }]
  const credits = createCredits({ readCodex: vi.fn(), now: () => 9 })
  credits.reportClaude(windows)
  credits.reportClaude(other, 'compte-b')
  expect(await credits.forAccount('claude-code', null)).toMatchObject({ windows })
  expect(await credits.forAccount('claude-code', 'compte-b')).toMatchObject({ windows: other })
  expect(await credits.forAccount('claude-code', 'compte-c')).toBeUndefined()
})

it('lit le quota Codex dans le dossier du compte de la session', async () => {
  const readCodex = vi.fn(async (account?: string) => (account ? [{ ...windows[0]!, resetsAt: 8_000 }] : windows))
  const credits = createCredits({ readCodex })
  await credits.refresh()
  expect(await credits.forAccount('codex', null)).toMatchObject({ status: 'known', windows })
  expect(await credits.forAccount('codex', 'compte-b')).toMatchObject({ status: 'known', windows: [{ resetsAt: 8_000 }] })
  expect(readCodex).toHaveBeenLastCalledWith('compte-b')
})

it('rend un quota inconnu quand le compte Codex ne répond pas', async () => {
  const credits = createCredits({ readCodex: async () => { throw new Error('non connecté') } })
  expect(await credits.forAccount('codex', 'compte-b')).toMatchObject({ status: 'unknown', reason: expect.stringContaining('non connecté') })
})

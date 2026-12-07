import { beforeEach, expect, it, vi } from 'vitest'
import type { MigrationRow, RestructurePlan } from '../../../shared/ipc'
import { registerRestructureHandlers } from './restructure-ipc'
import { applyRestructure } from './restructure-apply'
import { planRestructure } from './restructure-plan'

const handlers = vi.hoisted(() => new Map<string, (request: unknown) => Promise<unknown>>())
vi.mock('electron', () => ({}))
vi.mock('../shell/ipc', () => ({ handle: (channel: string, handler: never) => handlers.set(channel, handler) }))
vi.mock('./registry', () => ({ checkedProjectPath: async () => '/repo' }))
vi.mock('./restructure-plan', () => ({ planRestructure: vi.fn() }))
vi.mock('./restructure-apply', () => ({ applyRestructure: vi.fn() }))

const projectId = '11111111-1111-4111-8111-111111111111'
const revision = 'b'.repeat(40)
const rows: MigrationRow[] = [
  { oldPath: 'a.md', newPath: 'docs/a.md', role: 'product', referrers: [] },
  { oldPath: 'b.md', newPath: 'docs/b.md', role: 'product', referrers: [] },
]
const call = (channel: string, request: unknown) => handlers.get(channel)!(request)
const plan = () => call('projects:restructurePlan', { projectId, agent: 'claude-code' }) as Promise<RestructurePlan>

beforeEach(() => {
  handlers.clear()
  vi.mocked(applyRestructure).mockReset().mockResolvedValue({ worktreePath: '/w', branch: 'b', files: [], pullRequestUrl: null, pullRequestError: null })
  vi.mocked(planRestructure).mockReset().mockResolvedValue({ baseRevision: revision, rows })
  registerRestructureHandlers({} as never, { 'claude-code': 'c', codex: 'x' }, () => '/workspaces')
})

it('applique seulement le sous-ensemble choisi de la carte analysée, sur le SHA analysé', async () => {
  const { planId, rows: shown } = await plan()
  expect(shown).toEqual(rows)
  await call('projects:restructureApply', { projectId, planId, indexes: [1] })
  expect(applyRestructure).toHaveBeenCalledWith('/repo', '/workspaces', revision, [rows[1]])
})

it('refuse d’appliquer sans analyse préalable, sans rien lancer', async () => {
  await expect(call('projects:restructureApply', { projectId, planId: crypto.randomUUID(), indexes: [0] })).rejects.toThrow(/relancez l’analyse/)
  expect(applyRestructure).not.toHaveBeenCalled()
})

it('refuse une sélection inconnue avant d’appliquer, et consomme l’analyse', async () => {
  const { planId } = await plan()
  await expect(call('projects:restructureApply', { projectId, planId, indexes: [5] })).rejects.toThrow(/Sélection invalide/)
  expect(applyRestructure).not.toHaveBeenCalled()
  await expect(call('projects:restructureApply', { projectId, planId, indexes: [0] })).rejects.toThrow(/relancez l’analyse/)
})

it('n’applique une analyse qu’une seule fois', async () => {
  const { planId } = await plan()
  await call('projects:restructureApply', { projectId, planId, indexes: [0] })
  await expect(call('projects:restructureApply', { projectId, planId, indexes: [0] })).rejects.toThrow(/relancez l’analyse/)
  expect(applyRestructure).toHaveBeenCalledTimes(1)
})

it('après un refus de la base, une nouvelle analyse a son propre identifiant et l’ancien reste refusé', async () => {
  const { planId: stale } = await plan()
  vi.mocked(applyRestructure).mockRejectedValueOnce(new Error('La branche de base a changé depuis l’analyse'))
  await expect(call('projects:restructureApply', { projectId, planId: stale, indexes: [0] })).rejects.toThrow(/base a changé/)
  const { planId: fresh } = await plan()
  expect(fresh).not.toBe(stale)
  await expect(call('projects:restructureApply', { projectId, planId: stale, indexes: [0] })).rejects.toThrow(/relancez l’analyse/)
  await call('projects:restructureApply', { projectId, planId: fresh, indexes: [0] })
  expect(applyRestructure).toHaveBeenCalledTimes(2)
})

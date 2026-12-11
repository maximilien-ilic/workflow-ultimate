import { expect, it } from 'vitest'
import type { GitStatus } from '../../../shared/ipc'
import { linkChoices, replaceWorktreeSnapshot, type ProjectGroup, type WorktreeSummary } from './workspace'

const clean: GitStatus = {
  branch: 'main', shortSha: '1234567', modified: 0, staged: 0, untracked: 0, ahead: 0, behind: 0,
}
const main: WorktreeSummary = { path: '/repo', main: true, branch: 'main', status: clean }
const linked: WorktreeSummary = { path: '/linked', main: false, branch: 'topic', status: null }
const groups: ProjectGroup[] = [
  { project: { id: 'project', path: '/repo', name: 'repo', addedAt: 0 }, worktrees: [main, linked] },
  { project: { id: 'other', path: '/other', name: 'other', addedAt: 0 }, worktrees: [] },
]

it('conserve les groupes quand un nouveau relevé Git contient les mêmes données', () => {
  expect(replaceWorktreeSnapshot(groups, 'project', structuredClone([main, linked]))).toBe(groups)
})

it.each([
  ['modification', [{ ...main, status: { ...clean, modified: 1 } }, linked]],
  ['nouveau commit', [{ ...main, status: { ...clean, shortSha: '7654321' } }, linked]],
  ['changement d’amont', [{ ...main, status: { ...clean, behind: 3 } }, linked]],
  ['état perdu', [{ ...main, status: null }, linked]],
  ['état rétabli', [main, { ...linked, status: { ...clean, branch: 'topic' } }]],
  ['branche sans état Git', [main, { ...linked, branch: 'new-topic' }]],
  ['worktree retiré', [main]],
  ['worktree ajouté', [main, linked, { ...linked, path: '/new' }]],
  ['ordre changé', [linked, main]],
] satisfies [string, WorktreeSummary[]][])('conserve le changement de relevé Git (%s)', (_, worktrees) => {
  const next = replaceWorktreeSnapshot(groups, 'project', worktrees)
  expect(next).not.toBe(groups)
  expect(next[0]?.worktrees).toEqual(worktrees)
  expect(next[1]).toBe(groups[1])
})

it('préfère la branche lue dans l’état Git, y compris un HEAD détaché', () => {
  const detached = { ...main, status: { ...clean, branch: null } }
  const next = replaceWorktreeSnapshot(groups, 'project', [detached, linked])
  expect(next[0]?.worktrees[0]?.branch).toBeNull()
  expect(replaceWorktreeSnapshot(next, 'project', [detached, linked])).toBe(next)
})

it('propose chaque worktree lié à la même URL', () => {
  const link = { projectId: 'project', worktreePath: '/linked', url: 'https://github.com/o/r/issues/3' }
  const found = linkChoices(groups, [link, { ...link, worktreePath: '/repo' }])
  expect(found.map(({ path }) => path)).toEqual(['/linked', '/repo'])
  expect(new Set(found.map(({ id }) => id)).size).toBe(2)
})

it('retrouve le workspace d’un lien par son URL ou dépôt#numéro, et ignore un worktree disparu', () => {
  const url = 'https://github.com/o/r/pull/12'
  const link = { projectId: 'project', worktreePath: '/linked', url }
  expect(linkChoices(groups, [link, { ...link, worktreePath: '/gone' }])).toEqual([
    expect.objectContaining({ path: '/linked', key: 'worktree:/linked', title: `repo · topic · o/r#12 · ${url}` }),
  ])
})

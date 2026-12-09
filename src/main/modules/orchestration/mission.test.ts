import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../review/pull-request', () => ({ gh: vi.fn() }))
vi.mock('./github-sync', () => ({ readGithubRepo: vi.fn(async () => 'example/projet') }))
const { gh } = await import('../review/pull-request')
const { readMission } = await import('./mission')

const DOC = `# Mission

## Vision
Un poste de pilotage rapide.

## Anti-vision
Une usine à gaz lente.

## Mission
v1 utilisée tous les jours.

## Boss
- Jalon décembre

## Autre
ignoré
`
let root: string
const write = (text: string) => {
  mkdirSync(join(root, 'docs'), { recursive: true })
  writeFileSync(join(root, 'docs', 'MISSION.md'), text)
}
const milestones = (items: unknown[]) => vi.mocked(gh).mockResolvedValue({ code: 0, error: '', stdout: JSON.stringify(items) })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wu-mission-'))
  vi.mocked(gh).mockReset()
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('calcule la barre de vie du boss depuis le jalon GitHub du même titre', async () => {
  write(DOC)
  milestones([{ title: 'Autre', open_issues: 9, closed_issues: 0 }, { title: 'jalon décembre', open_issues: 3, closed_issues: 5 }])
  expect((await readMission(root))?.boss).toEqual({ title: 'jalon décembre', open: 3, closed: 5 })
  expect(gh).toHaveBeenCalledWith(root, expect.arrayContaining(['api', '--hostname', 'github.com']))
})

it('garde le texte du fichier quand le jalon est introuvable ou que gh échoue', async () => {
  write(DOC)
  milestones([])
  expect(await readMission(root)).toMatchObject({ vision: 'Un poste de pilotage rapide.', bossTitle: 'Jalon décembre', boss: null })
  vi.mocked(gh).mockResolvedValue({ code: 1, error: 'hors ligne', stdout: '' })
  expect((await readMission(root))?.boss).toBeNull()
})

it('n’appelle pas GitHub sans boss', async () => {
  write('## Vision\nSeule\n')
  expect(await readMission(root)).toMatchObject({ vision: 'Seule', bossTitle: '', boss: null })
  expect(gh).not.toHaveBeenCalled()
})

const MILESTONES_PER_PAGE = 100
const MAX_MILESTONE_PAGES = 10
const fullPage = (title = 'Ancien') =>
  Array.from({ length: MILESTONES_PER_PAGE }, (_, index) => ({ title: `${title} ${index}`, open_issues: 0, closed_issues: 1 }))

it('trouve le jalon sur une page suivante de GitHub', async () => {
  write(DOC)
  vi.mocked(gh)
    .mockResolvedValueOnce({ code: 0, error: '', stdout: JSON.stringify(fullPage()) })
    .mockResolvedValueOnce({ code: 0, error: '', stdout: JSON.stringify([{ title: 'Jalon décembre', open_issues: 2, closed_issues: 6 }]) })
  expect((await readMission(root))?.boss).toEqual({ title: 'Jalon décembre', open: 2, closed: 6 })
  expect(vi.mocked(gh).mock.calls.map(([, args]) => args[3])).toEqual([
    `repos/example/projet/milestones?state=all&per_page=${MILESTONES_PER_PAGE}&page=1`,
    `repos/example/projet/milestones?state=all&per_page=${MILESTONES_PER_PAGE}&page=2`,
  ])
})

it('borne les pages lues et laisse le boss à null sans perdre le texte du fichier', async () => {
  write(DOC)
  vi.mocked(gh).mockImplementation(async () => ({ code: 0, error: '', stdout: JSON.stringify(fullPage()) }))
  expect(await readMission(root)).toMatchObject({ vision: 'Un poste de pilotage rapide.', boss: null })
  expect(gh).toHaveBeenCalledTimes(MAX_MILESTONE_PAGES)
})

it('garde le texte du fichier quand une page suivante échoue', async () => {
  write(DOC)
  vi.mocked(gh)
    .mockResolvedValueOnce({ code: 0, error: '', stdout: JSON.stringify(fullPage()) })
    .mockResolvedValueOnce({ code: 1, error: 'limite atteinte', stdout: '' })
  expect(await readMission(root)).toMatchObject({ vision: 'Un poste de pilotage rapide.', boss: null })
})

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../review/pull-request', () => ({ gh: vi.fn() }))
vi.mock('./github-sync', () => ({ readGithubRepo: vi.fn(async () => 'example/projet') }))
const { gh } = await import('../review/pull-request')
const { readMission, readMissionBoss } = await import('./mission')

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
  expect(await readMissionBoss(root)).toEqual({ title: 'jalon décembre', open: 3, closed: 5 })
  expect(gh).toHaveBeenCalledWith(root, expect.arrayContaining(['api', '--hostname', 'github.com']))
})

it('lit le texte du fichier sans attendre GitHub', async () => {
  write(DOC)
  expect(await readMission(root)).toEqual({
    vision: 'Un poste de pilotage rapide.', antiVision: 'Une usine à gaz lente.', mission: 'v1 utilisée tous les jours.', bossTitle: 'Jalon décembre',
  })
  expect(gh).not.toHaveBeenCalled()
})

it('laisse le boss à null quand le jalon est introuvable ou que gh échoue', async () => {
  write(DOC)
  milestones([])
  expect(await readMissionBoss(root)).toBeNull()
  vi.mocked(gh).mockResolvedValue({ code: 1, error: 'hors ligne', stdout: '' })
  expect(await readMissionBoss(root)).toBeNull()
})

it('n’appelle pas GitHub sans boss ni fichier', async () => {
  expect(await readMissionBoss(root)).toBeNull()
  write('## Vision\nSeule\n')
  expect(await readMission(root)).toMatchObject({ vision: 'Seule', bossTitle: '' })
  expect(await readMissionBoss(root)).toBeNull()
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
  expect(await readMissionBoss(root)).toEqual({ title: 'Jalon décembre', open: 2, closed: 6 })
  expect(vi.mocked(gh).mock.calls.map(([, args]) => args[3])).toEqual([
    `repos/example/projet/milestones?state=all&per_page=${MILESTONES_PER_PAGE}&page=1`,
    `repos/example/projet/milestones?state=all&per_page=${MILESTONES_PER_PAGE}&page=2`,
  ])
})

it('borne les pages lues et laisse le boss à null', async () => {
  write(DOC)
  vi.mocked(gh).mockImplementation(async () => ({ code: 0, error: '', stdout: JSON.stringify(fullPage()) }))
  expect(await readMissionBoss(root)).toBeNull()
  expect(gh).toHaveBeenCalledTimes(MAX_MILESTONE_PAGES)
})

it('laisse le boss à null quand une page suivante échoue', async () => {
  write(DOC)
  vi.mocked(gh)
    .mockResolvedValueOnce({ code: 0, error: '', stdout: JSON.stringify(fullPage()) })
    .mockResolvedValueOnce({ code: 1, error: 'limite atteinte', stdout: '' })
  expect(await readMissionBoss(root)).toBeNull()
})

it('cherche le boss du texte déjà lu, même si le fichier change entre les deux lectures', async () => {
  write(DOC.replace('Jalon décembre', 'Jalon A'))
  expect(await readMission(root)).toMatchObject({ bossTitle: 'Jalon A' })
  write(DOC.replace('Jalon décembre', 'Jalon B'))
  milestones([{ title: 'Jalon A', open_issues: 1, closed_issues: 1 }, { title: 'Jalon B', open_issues: 9, closed_issues: 0 }])
  expect(await readMissionBoss(root)).toEqual({ title: 'Jalon A', open: 1, closed: 1 })

  write('## Vision\nSans boss\n')
  expect(await readMission(root)).toMatchObject({ bossTitle: '' })
  write(DOC.replace('Jalon décembre', 'Jalon B'))
  vi.mocked(gh).mockClear()
  expect(await readMissionBoss(root)).toBeNull()
  expect(gh).not.toHaveBeenCalled()
})

const MAX_KEPT_READS = 32

it('ne garde qu’un nombre borné de lectures et relit le fichier d’un dossier oublié', async () => {
  write(DOC.replace('Jalon décembre', 'Jalon A'))
  await readMission(root)
  const others = Array.from({ length: MAX_KEPT_READS }, () => mkdtempSync(join(tmpdir(), 'wu-mission-autre-')))
  try {
    for (const other of others) await readMission(other)
  } finally {
    for (const other of others) rmSync(other, { recursive: true, force: true })
  }
  write(DOC.replace('Jalon décembre', 'Jalon B'))
  milestones([{ title: 'Jalon A', open_issues: 1, closed_issues: 1 }, { title: 'Jalon B', open_issues: 9, closed_issues: 0 }])
  expect(await readMissionBoss(root)).toEqual({ title: 'Jalon B', open: 9, closed: 0 })
})

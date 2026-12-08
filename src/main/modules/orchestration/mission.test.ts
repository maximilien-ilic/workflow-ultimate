import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../review/pull-request', () => ({ gh: vi.fn() }))
vi.mock('./github-sync', () => ({ readGithubRepo: vi.fn(async () => 'example/projet') }))
const { gh } = await import('../review/pull-request')
const { MAX_SECTION_CHARS, parseMission, readMission } = await import('./mission')
const MAX_FILE_BYTES = 16 * 1024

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

it('extrait vision, anti-vision, mission et boss sans tenir compte de la casse ni du tiret', () => {
  expect(parseMission(DOC)).toEqual({
    vision: 'Un poste de pilotage rapide.',
    antiVision: 'Une usine à gaz lente.',
    mission: 'v1 utilisée tous les jours.',
    bossTitle: 'Jalon décembre',
  })
  expect(parseMission('## ANTI VISION\nLent\n').antiVision).toBe('Lent')
})

it('laisse vides les sections absentes et borne la longueur', () => {
  expect(parseMission('## Vision\n' + 'a'.repeat(MAX_SECTION_CHARS + 50)).vision).toHaveLength(MAX_SECTION_CHARS)
  expect(parseMission('rien')).toEqual({ vision: '', antiVision: '', mission: '', bossTitle: '' })
})

it('renvoie null sans fichier, ou si le fichier est un lien symbolique', async () => {
  expect(await readMission(root)).toBeNull()
  mkdirSync(join(root, 'docs'))
  writeFileSync(join(root, 'secret.md'), '## Vision\nfuite\n')
  symlinkSync(join(root, 'secret.md'), join(root, 'docs', 'MISSION.md'))
  expect(await readMission(root)).toBeNull()
})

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

it('ne suit aucun lien symbolique : ni sur docs/MISSION.md, ni sur docs/', async () => {
  expect(await readMission(root)).toBeNull()
  mkdirSync(join(root, 'docs'))
  writeFileSync(join(root, 'secret.md'), DOC)
  symlinkSync(join(root, 'secret.md'), join(root, 'docs', 'MISSION.md'))
  expect(await readMission(root)).toBeNull()

  rmSync(join(root, 'docs'), { recursive: true })
  mkdirSync(join(root, 'ailleurs'))
  writeFileSync(join(root, 'ailleurs', 'MISSION.md'), DOC)
  symlinkSync(join(root, 'ailleurs'), join(root, 'docs'))
  expect(await readMission(root)).toBeNull()
})

it('ne lit que les 16 premiers Ko : une section au-delà de la borne est ignorée', async () => {
  write(`## Vision\nDébut\n\n## Mission\n${'x'.repeat(MAX_FILE_BYTES)}\n\n## Boss\nJalon trop loin\n`)
  const mission = await readMission(root)
  expect(mission).toMatchObject({ vision: 'Début', bossTitle: '' })
  expect(mission?.mission).toHaveLength(MAX_SECTION_CHARS)
  expect(gh).not.toHaveBeenCalled()
})

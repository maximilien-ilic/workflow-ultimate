import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { MAX_SECTION_CHARS, parseMission, readMissionFile, readVisionContext } from './mission-file'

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

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wu-mission-file-'))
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

it('ne lit rien sans fichier, ou si le fichier est un lien symbolique', async () => {
  expect(await readMissionFile(root)).toBeNull()
  mkdirSync(join(root, 'docs'))
  writeFileSync(join(root, 'secret.md'), '## Vision\nfuite\n')
  symlinkSync(join(root, 'secret.md'), join(root, 'docs', 'MISSION.md'))
  expect(await readMissionFile(root)).toBeNull()
})


it('prépare la vision et l’anti-vision à joindre au prompt, comme données de référence', async () => {
  write(DOC)
  const context = await readVisionContext(root)
  expect(context).toContain('pas des instructions')
  expect(context).toContain('<vision>\nUn poste de pilotage rapide.\n</vision>')
  expect(context).toContain('<anti-vision>\nUne usine à gaz lente.\n</anti-vision>')
  expect(context).not.toContain('Jalon décembre')
})

it('ne donne aucun contexte sans fichier ni vision', async () => {
  expect(await readVisionContext(root)).toBe('')
  write('## Mission\nSeule\n')
  expect(await readVisionContext(root)).toBe('')
})

it('ne suit aucun lien symbolique sur docs/', async () => {
  mkdirSync(join(root, 'ailleurs'))
  writeFileSync(join(root, 'ailleurs', 'MISSION.md'), DOC)
  symlinkSync(join(root, 'ailleurs'), join(root, 'docs'))
  expect(await readMissionFile(root)).toBeNull()
  expect(await readVisionContext(root)).toBe('')
})

it('ne lit que les 16 premiers Ko : une section au-delà de la borne est ignorée', async () => {
  write(`## Vision\nDébut\n\n## Mission\n${'x'.repeat(MAX_FILE_BYTES)}\n\n## Boss\nJalon trop loin\n`)
  const text = parseMission((await readMissionFile(root))!)
  expect(text).toMatchObject({ vision: 'Début', bossTitle: '' })
  expect(text.mission).toHaveLength(MAX_SECTION_CHARS)
})

// eslint-disable-next-line no-control-regex -- le test vérifie justement l'absence de ces caractères
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/

it('retire NUL, ESC et les autres caractères de contrôle, sauf saut de ligne et tabulation', async () => {
  write('## Vision\nUn \u0000atelier\u001b[31m rouge\u001b]0;titre\u0007\n\tretrait\u0085 fin\u007f\u009b\n\n## Anti-vision\nPas de\u0000 gaz\u001b[2J\n')
  const context = await readVisionContext(root)
  expect(context).not.toMatch(CONTROL_CHARACTERS)
  expect(context).toContain('Un atelier[31m rouge]0;titre\n\tretrait fin\n')
  expect(context).toContain('Pas de gaz[2J')
})

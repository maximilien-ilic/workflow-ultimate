import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { userDisablesHooks } from './claude-hooks'

let root: string
let home: string
let cwd: string
let managed: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wu-hooks-'))
  home = join(root, 'home')
  cwd = join(root, 'work')
  managed = join(root, 'managed-settings.json') // jamais le vrai /etc/claude-code
  mkdirSync(join(home, '.claude'), { recursive: true })
  mkdirSync(join(cwd, '.claude'), { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const check = () => userDisablesHooks({ cwd, home, env: {}, managed })
const disabled = JSON.stringify({ disableAllHooks: true })

it('ne voit aucun blocage dans des réglages vides, absents ou qui laissent les hooks actifs', () => {
  expect(check()).toBe(false)
  writeFileSync(join(home, '.claude/settings.json'), JSON.stringify({ model: 'opus', disableAllHooks: false }))
  expect(check()).toBe(false)
})

it('voit disableAllHooks dans les réglages de l’utilisateur, du projet et locaux', () => {
  writeFileSync(join(home, '.claude/settings.json'), disabled)
  expect(check()).toBe(true)
  writeFileSync(join(home, '.claude/settings.json'), '{}')
  writeFileSync(join(cwd, '.claude/settings.json'), disabled)
  expect(check()).toBe(true)
  writeFileSync(join(cwd, '.claude/settings.json'), '{}')
  writeFileSync(join(cwd, '.claude/settings.local.json'), disabled)
  expect(check()).toBe(true)
})

it('respecte CLAUDE_CONFIG_DIR et ne lit jamais le dossier personnel dans ce cas', () => {
  writeFileSync(join(home, '.claude/settings.json'), disabled)
  const other = join(root, 'other')
  mkdirSync(other)
  expect(userDisablesHooks({ cwd, home, env: { CLAUDE_CONFIG_DIR: other }, managed })).toBe(false)
  writeFileSync(join(other, 'settings.json'), disabled)
  expect(userDisablesHooks({ cwd, home, env: { CLAUDE_CONFIG_DIR: other }, managed })).toBe(true)
})

it('ne parie pas sur un fichier illisible : les hooks sont supposés actifs', () => {
  writeFileSync(join(home, '.claude/settings.json'), '{ pas du json')
  expect(check()).toBe(false)
})

const enabled = JSON.stringify({ disableAllHooks: false })

it('prend la dernière valeur dans l’ordre utilisateur, projet, local : un réglage local qui remet les hooks l’emporte', () => {
  writeFileSync(join(home, '.claude/settings.json'), disabled)
  writeFileSync(join(cwd, '.claude/settings.local.json'), enabled)
  expect(check()).toBe(false)
  writeFileSync(join(cwd, '.claude/settings.json'), enabled)
  writeFileSync(join(cwd, '.claude/settings.local.json'), '{}') // sans valeur : celle du projet reste
  expect(check()).toBe(false)
  writeFileSync(join(cwd, '.claude/settings.local.json'), disabled)
  expect(check()).toBe(true)
})

it('laisse l’administrateur l’emporter sur tous les autres réglages', () => {
  writeFileSync(join(home, '.claude/settings.json'), disabled)
  writeFileSync(join(cwd, '.claude/settings.local.json'), enabled)
  writeFileSync(managed, disabled)
  expect(check()).toBe(true)
  writeFileSync(managed, enabled)
  writeFileSync(join(cwd, '.claude/settings.local.json'), disabled)
  expect(check()).toBe(false)
})

it('ignore une valeur qui n’est pas un booléen', () => {
  writeFileSync(join(home, '.claude/settings.json'), disabled)
  writeFileSync(join(cwd, '.claude/settings.json'), JSON.stringify({ disableAllHooks: 'false' }))
  expect(check()).toBe(true)
})

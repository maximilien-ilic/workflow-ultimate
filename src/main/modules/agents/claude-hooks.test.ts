import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { userDisablesHooks } from './claude-hooks'

let root: string
let home: string
let cwd: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wu-hooks-'))
  home = join(root, 'home')
  cwd = join(root, 'work')
  mkdirSync(join(home, '.claude'), { recursive: true })
  mkdirSync(join(cwd, '.claude'), { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const check = () => userDisablesHooks({ cwd, home, env: {} })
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
  expect(userDisablesHooks({ cwd, home, env: { CLAUDE_CONFIG_DIR: other } })).toBe(false)
  writeFileSync(join(other, 'settings.json'), disabled)
  expect(userDisablesHooks({ cwd, home, env: { CLAUDE_CONFIG_DIR: other } })).toBe(true)
})

it('ne parie pas sur un fichier illisible : les hooks sont supposés actifs', () => {
  writeFileSync(join(home, '.claude/settings.json'), '{ pas du json')
  expect(check()).toBe(false)
})

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { userHasStatusLine } from './claude-statusline'

let root: string
let home: string
let cwd: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wu-statusline-'))
  home = join(root, 'home')
  cwd = join(root, 'work')
  mkdirSync(join(home, '.claude'), { recursive: true })
  mkdirSync(join(cwd, '.claude'), { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const managed = () => join(root, 'managed-settings.json') // jamais le vrai /etc/claude-code
const check = () => userHasStatusLine({ cwd, home, env: {}, managed: managed() })

it("ne voit aucune barre d'état dans des réglages vides ou absents", () => {
  expect(check()).toBe(false)
  writeFileSync(join(home, '.claude/settings.json'), JSON.stringify({ model: 'opus' }))
  expect(check()).toBe(false)
})

it("voit la barre d'état de l'utilisateur, du projet et locale", () => {
  const status = JSON.stringify({ statusLine: { type: 'command', command: 'x' } })
  writeFileSync(join(home, '.claude/settings.json'), status)
  expect(check()).toBe(true)
  writeFileSync(join(home, '.claude/settings.json'), '{}')
  writeFileSync(join(cwd, '.claude/settings.json'), status)
  expect(check()).toBe(true)
  writeFileSync(join(cwd, '.claude/settings.json'), '{}')
  writeFileSync(join(cwd, '.claude/settings.local.json'), status)
  expect(check()).toBe(true)
})

it('respecte CLAUDE_CONFIG_DIR', () => {
  const other = join(root, 'other')
  mkdirSync(other)
  writeFileSync(join(other, 'settings.json'), JSON.stringify({ statusLine: {} }))
  expect(userHasStatusLine({ cwd, home, env: { CLAUDE_CONFIG_DIR: other }, managed: managed() })).toBe(true)
})

it('par prudence, un fichier illisible compte comme une barre configurée', () => {
  writeFileSync(join(home, '.claude/settings.json'), '{ pas du json')
  expect(check()).toBe(true)
})

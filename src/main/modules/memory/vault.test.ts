import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { withDirectory, notes, propose, decide, context } from './vault'

const root = mkdtempSync(join(tmpdir(), 'memory-'))
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('isole la proposition jusqu’à son acceptation et respecte le budget', () => {
  withDirectory(join(root, 'vault'), true, (dir) => {
    const id = propose(dir, 'SQLite\nUtiliser WAL pour SQLite.')
    expect(notes(dir)).toEqual([])
    decide(dir, id, true)
    const saved = notes(dir)
    expect(saved).toHaveLength(1)
    expect(context(saved, 'SQLite', 500)).toContain('WAL')
    expect(context(saved, 'SQLite', 2)).toBe('')
    expect(context(saved, 'paysage', 500)).toBe('')
    expect(() => propose(dir, 'Contact\na@exemple.fr')).toThrow()
  })
})

it('extrait les cibles des liens wiki avec un titre affiché ou une section', () => {
  withDirectory(join(root, 'vault'), true, (dir) => {
    writeFileSync(join(dir, 'index.md'), '# Index\n[[SQLite#WAL|Journal]] [[commandes|Commandes]] [[#Introduction]]')
    expect(notes(dir)[0]?.links).toEqual(['SQLite', 'commandes'])
  })
})

it('refuse les liens dans les ancêtres et ignore les notes liées', () => {
  mkdirSync(root, { recursive: true })
  symlinkSync(root, join(root, 'alias'))
  expect(() => withDirectory(join(root, 'alias', 'test'), true, () => null)).toThrow()
  writeFileSync(join(root, 'private'), 'privé')
  symlinkSync(join(root, 'private'), join(root, 'note.md'))
  withDirectory(root, false, (dir) => expect(notes(dir)).toEqual([]))
})

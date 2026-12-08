import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { withDirectory, notes, propose, decide, context, writeJournal } from './vault'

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

it('écrit le bilan du jour une seule fois, hors des notes injectées dans le contexte', () => {
  withDirectory(join(root, 'vault'), true, (dir) => {
    expect(writeJournal(dir, '2026-12-08', '## Bilan du soir\n- fait')).toBe(true)
    expect(writeJournal(dir, '2026-12-08', '## Bilan du soir\n- autre')).toBe(false)
    expect(readFileSync(join(dir, 'Journal', '2026-12-08.md'), 'utf8')).toBe('## Bilan du soir\n- fait\n')
    expect(notes(dir)).toEqual([])
  })
})

it('refuse un bilan sensible ou une date invalide et ne suit pas un lien symbolique', () => {
  withDirectory(join(root, 'vault'), true, (dir) => {
    expect(() => writeJournal(dir, '2026-12-08', '## Bilan du soir\ntoken: abcdef')).toThrow()
    expect(() => writeJournal(dir, '../x', '## Bilan du soir')).toThrow()
    mkdirSync(join(dir, 'Journal'))
    writeFileSync(join(root, 'cible'), 'privé')
    symlinkSync(join(root, 'cible'), join(dir, 'Journal', '2026-12-09.md'))
    expect(() => writeJournal(dir, '2026-12-09', '## Bilan du soir')).toThrow()
    expect(readFileSync(join(root, 'cible'), 'utf8')).toBe('privé')
  })
})

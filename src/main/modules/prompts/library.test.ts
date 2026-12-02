import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import { promptLibrary } from './library'

test('recherche littérale, suppression, expiration et désactivation de l’historique', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync('src/main/modules/shell/migrations/014-prompt-library.sql', 'utf8'))
  const library = promptLibrary(db)
  library.remember('100% prêt')
  library.remember('autre')
  expect(library.search('%')).toHaveLength(1)
  library.remove(library.search('%')[0]!.id)
  expect(library.search('%')).toEqual([])
  db.exec('UPDATE prompt_history SET created = 0')
  expect(library.search('')).toEqual([])
  library.configure(false, 7)
  library.remember('privé')
  expect(library.search('')).toEqual([])
  expect(library.catalog().enabled).toBe(false)
  expect(library.catalog().templates).toHaveLength(6)
  db.close()
})

test('la migration 014 conserve les projets de la version 013 et initialise le composeur une fois', () => {
  using db = new DatabaseSync(':memory:')
  migrate(db, migrations.filter(m => m.version <= 13))
  db.exec("INSERT INTO projects(id, path, git_dir, name, added_at) VALUES ('p', '/repo', '/repo/.git', 'Avant', 1)")
  migrate(db, migrations.filter(m => m.version <= 14))
  migrate(db, migrations.filter(m => m.version <= 14))
  expect(db.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 14 })
  expect(db.prepare('SELECT name FROM projects WHERE id=?').get('p')).toMatchObject({ name: 'Avant' })
  expect(promptLibrary(db).catalog().templates).toHaveLength(6)
})

import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import { createReviewComments } from './comments'

const target = { projectId: 'project', worktreePath: '/repo' }
let db: DatabaseSync

beforeEach(() => {
  db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true })
  migrate(db, migrations.slice(0, -1))
  db.prepare('INSERT INTO projects (id, path, git_dir, name, added_at) VALUES (?, ?, ?, ?, ?)').run(
    target.projectId, '/repo', '/repo/.git', 'repo', 0,
  )
  migrate(db, migrations)
})
afterEach(() => db.close())

it('conserve les commentaires par worktree et marque uniquement le lot effectivement transmis', async () => {
  const comments = createReviewComments(db)
  comments.add(target, { path: 'src/a.ts', line: 3, side: 'after', body: 'Vérifier le total.' })
  comments.add(target, { path: 'src/b.ts', line: 7, side: 'after', body: 'Ajouter un test.' })
  const another = { ...target, worktreePath: '/autre' }
  comments.add(another, { path: 'src/a.ts', line: 1, side: 'after', body: 'Autre worktree' })

  const write = vi.fn(async () => {
    comments.add(target, { path: 'src/c.ts', line: 1, side: 'after', body: 'Ajout pendant l’envoi' })
  })
  await expect(comments.send(target, write)).resolves.toBe(2)
  expect(write).toHaveBeenCalledExactlyOnceWith(
    '\x1b[200~Commentaires de revue :\nsrc/a.ts:3 (après) — Vérifier le total.\nsrc/b.ts:7 (après) — Ajouter un test.\x1b[201~\r',
  )
  expect(createReviewComments(db).list(target).map(({ sentAt }) => sentAt !== null)).toEqual([true, true, false])
  expect(comments.list(another)[0]?.sentAt).toBeNull()
})

it('neutralise un ESC[201~ et un C1 des commentaires avant de les écrire en un collage', async () => {
  const comments = createReviewComments(db)
  comments.add(target, { path: 'a\x9bb', line: 1, side: 'after', body: 'x\x1b[201~y\x9b31mz' })
  const write = vi.fn(async () => {})
  await comments.send(target, write)
  expect(write).toHaveBeenCalledExactlyOnceWith(
    '\x1b[200~Commentaires de revue :\na b:1 (après) — x [201~y 31mz\x1b[201~\r',
  )
})

it('refuse un envoi concurrent et permet de réessayer après le refus du PTY', async () => {
  const comments = createReviewComments(db)
  comments.add(target, { path: 'a', line: 1, side: 'after', body: 'Question' })
  let failWrite!: (error: Error) => void
  const write = new Promise<void>((_, reject) => { failWrite = reject })
  const sending = comments.send(target, () => write)
  const retry = vi.fn(async () => {})
  try {
    expect(comments.list(target)[0]?.sentAt).toBeNull()
    await expect(comments.send(target, retry)).rejects.toThrow(/déjà en cours/)
    expect(retry).not.toHaveBeenCalled()
  } finally {
    failWrite(new Error('PTY fermé'))
    await expect(sending).rejects.toThrow('PTY fermé')
  }
  expect(comments.list(target)[0]?.sentAt).toBeNull()
  await expect(comments.send(target, retry)).resolves.toBe(1)
  expect(retry).toHaveBeenCalledOnce()
  expect(comments.list(target)[0]?.sentAt).toEqual(expect.any(Number))
})

it('migre les anciens commentaires avec un côté indéterminé', async () => {
  using previous = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true })
  migrate(previous, migrations.slice(0, 8))
  previous.exec(`
    INSERT INTO projects (id, path, git_dir, name, added_at) VALUES ('project', '/repo', '/repo/.git', 'repo', 0);
    INSERT INTO review_comments (project_id, worktree_path, path, line, body)
    VALUES ('project', '/repo', 'a.txt', 3, 'Commentaire existant');
  `)
  migrate(previous, migrations)
  const comments = createReviewComments(previous)
  expect(comments.list(target)).toEqual([
    { id: 1, path: 'a.txt', line: 3, body: 'Commentaire existant', side: null, sentAt: null },
  ])
  const write = vi.fn(async () => {})
  await expect(comments.send(target, write)).resolves.toBe(1)
  expect(write).toHaveBeenCalledWith(expect.stringContaining('a.txt:3 (côté indéterminé) — Commentaire existant'))
})

it('migre depuis la version 016 et conserve les commentaires utilisateur', () => {
  using previous = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true })
  migrate(previous, migrations.filter(({ version }) => version <= 16))
  expect(previous.prepare('PRAGMA user_version').get()).toEqual({ user_version: 16 })
  previous.exec(`
    INSERT INTO projects (id, path, git_dir, name, added_at) VALUES ('project', '/repo', '/repo/.git', 'repo', 0);
    INSERT INTO review_comments (project_id, worktree_path, path, line, side, body, sent_at)
    VALUES ('project', '/repo', 'ancien.txt', 2, 'after', 'Commentaire existant', 42);
  `)
  migrate(previous, migrations)
  const comments = createReviewComments(previous)
  comments.addFindings(target, 'claude-code', [
    { path: 'a.txt', line: 2, side: 'before', body: 'Régression', blocking: true },
  ])
  expect(comments.list(target)).toEqual([
    { id: 1, path: 'ancien.txt', line: 2, side: 'after', body: 'Commentaire existant', sentAt: 42 },
    { id: 2, path: 'a.txt', line: 2, side: 'before', body: 'Régression', reviewer: 'claude-code', blocking: true, sentAt: null },
  ])
})

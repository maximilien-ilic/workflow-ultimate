import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { migrate } from '../db'
import { migrations } from './index'

const migration = migrations.find(({ name }) => name === 'run-message-unique-ids')!

it('garde les questions existantes et ne réutilise plus l’id de la dernière supprimée', () => {
  using db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db, migrations.filter(({ version }) => version < migration.version))
  db.prepare("INSERT INTO projects (id, path, git_dir, name, added_at) VALUES ('p', '/p', '/p/.git', 'p', 1)").run()
  for (const id of [1, 2]) {
    db.prepare("INSERT INTO tasks (id, project_id, title, body, status) VALUES (?, 'p', 't', '', 'doing')").run(id)
    db.prepare(`INSERT INTO workers (id, project_id, task_id, agent, branch, worktree_path, created_at)
      VALUES (?, 'p', ?, 'codex', ?, '/w', 1)`).run(id, id, `feat/${id}-t`)
  }
  db.prepare("INSERT INTO runs (id, project_id, title, created_at) VALUES (1, 'p', 'Run', 1)").run()
  db.exec(`INSERT INTO run_messages
    (id, run_id, from_worker_id, to_worker_id, question, status, answer, answered_by, deadline_at, created_at, answered_at)
    VALUES (2, 1, 1, 2, 'Q ?', 'answered', 'R', 'agent', 3, 1, 2), (5, 1, 2, NULL, 'H ?', 'escalated', NULL, NULL, 4, 2, NULL)`)
  const rows = () => db.prepare('SELECT * FROM run_messages ORDER BY id').all()
  const before = rows()

  migrate(db, migrations)

  expect(rows()).toEqual(before)
  expect(db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'run_messages'").get()).toEqual({ seq: 5 })
  expect(db.prepare("SELECT tbl_name AS tableName FROM sqlite_master WHERE name = 'run_messages_run'").get())
    .toEqual({ tableName: 'run_messages' })
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  expect(() => db.prepare("UPDATE run_messages SET status = 'perdu'").run()).toThrow()
  expect(() => db.prepare("UPDATE run_messages SET answered_by = 'robot'").run()).toThrow()

  db.prepare('DELETE FROM run_messages WHERE id = 5').run()
  const { lastInsertRowid } = db.prepare(`INSERT INTO run_messages (run_id, from_worker_id, question, status, deadline_at, created_at)
    VALUES (1, 1, 'Neuve', 'pending', 2, 1)`).run()
  expect(lastInsertRowid).toBe(6)
  // La cascade passe toujours par le destinataire, puis par le projet.
  db.prepare('DELETE FROM workers WHERE id = 2').run()
  expect(rows()).toEqual([expect.objectContaining({ id: 6 })])
  db.prepare("DELETE FROM projects WHERE id = 'p'").run()
  expect(rows()).toEqual([])
})

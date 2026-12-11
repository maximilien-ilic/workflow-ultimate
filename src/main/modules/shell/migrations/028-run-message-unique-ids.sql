-- Sans AUTOINCREMENT, SQLite réattribue l'id de la dernière question supprimée (retrait de projet) : une réponse tardive en visait alors une autre.
-- Les questions existantes sont copiées telles quelles ; la copie avec leurs ids place la séquence au plus grand.
CREATE TABLE run_messages_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  from_worker_id INTEGER NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  to_worker_id INTEGER REFERENCES workers(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'answered', 'escalated')),
  answer TEXT,
  answered_by TEXT CHECK (answered_by IN ('agent', 'human')),
  deadline_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  answered_at INTEGER
);

INSERT INTO run_messages_new
  (id, run_id, from_worker_id, to_worker_id, question, status, answer, answered_by, deadline_at, created_at, answered_at)
  SELECT id, run_id, from_worker_id, to_worker_id, question, status, answer, answered_by, deadline_at, created_at, answered_at
  FROM run_messages;

DROP TABLE run_messages;

ALTER TABLE run_messages_new RENAME TO run_messages;

CREATE INDEX run_messages_run ON run_messages (run_id, id);

-- Runs (#696) : des workers d'un projet regroupés, et les questions entre leurs agents et l'humain.
-- Les portes de décision (#697) s'ajouteront dans leur propre table, rattachée à `runs.id` et `workers.id`.
CREATE TABLE runs (
  id INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX runs_project ON runs (project_id, id);

-- Un worker appartient à un seul run.
CREATE TABLE run_workers (
  worker_id INTEGER PRIMARY KEY REFERENCES workers(id) ON DELETE CASCADE,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE
);

CREATE INDEX run_workers_run ON run_workers (run_id);

-- Question (ask) d'un worker à un autre worker du run, ou à l'humain (to_worker_id NULL), et sa réponse (reply).
-- escalated : sans réponse au délai, l'humain peut répondre à la place du destinataire.
CREATE TABLE run_messages (
  id INTEGER PRIMARY KEY,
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

CREATE INDEX run_messages_run ON run_messages (run_id, id);

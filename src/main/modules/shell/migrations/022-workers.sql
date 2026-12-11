-- Workers supervisés (#698) : une tâche confiée à un agent, dans un worktree fixe pour tous ses essais.
-- Les runs (#696) et les portes de décision (#697) s'y rattacheront par `workers.id`, dans leurs propres tables.
CREATE TABLE workers (
  id INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  agent TEXT NOT NULL CHECK (agent IN ('claude-code', 'codex')),
  branch TEXT NOT NULL,
  worktree_path TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX workers_project ON workers (project_id, id);

-- Un essai par lancement ou relance : l'historique (état final et fin de sortie lisible) reste après une relance.
CREATE TABLE worker_attempts (
  id INTEGER PRIMARY KEY,
  worker_id INTEGER NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('running', 'stopped', 'done', 'failed')),
  output TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX worker_attempts_worker ON worker_attempts (worker_id, id);
CREATE INDEX worker_attempts_session ON worker_attempts (session_id, id);

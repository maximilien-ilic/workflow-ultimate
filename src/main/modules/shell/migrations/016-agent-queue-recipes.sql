-- File « quand il a fini » : prompts en attente, par session d'agent, dans l'ordre d'envoi.
CREATE TABLE agent_prompt_queue (
  id INTEGER PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  body TEXT NOT NULL
);

CREATE INDEX agent_prompt_queue_session ON agent_prompt_queue (session_id, position);

-- Recettes : ticket → worktree → agent → tests → PR. `step` est l'étape courante, `status` l'état de la recette.
CREATE TABLE recipe_runs (
  id INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  agent TEXT NOT NULL CHECK (agent IN ('claude-code', 'codex')),
  step TEXT NOT NULL CHECK (step IN ('worktree', 'agent', 'tests', 'pr')),
  status TEXT NOT NULL CHECK (status IN ('running', 'stopped', 'failed', 'done')),
  detail TEXT NOT NULL DEFAULT '',
  branch TEXT,
  worktree_path TEXT,
  pr_url TEXT,
  updated_at INTEGER NOT NULL
);

CREATE INDEX recipe_runs_project ON recipe_runs (project_id, id);

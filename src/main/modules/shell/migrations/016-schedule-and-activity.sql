-- Prompts programmés et reprises à l'heure annoncée : une ligne par envoi prévu, un seul essai.
CREATE TABLE scheduled_prompts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('prompt', 'resume')),
  prompt     TEXT NOT NULL,
  run_at     INTEGER NOT NULL,  -- ms epoch
  state      TEXT NOT NULL CHECK (state IN ('pending', 'sent', 'missed', 'failed', 'cancelled')),
  detail     TEXT,              -- raison d'un envoi manqué ou échoué
  created_at INTEGER NOT NULL
);
CREATE INDEX scheduled_prompts_pending ON scheduled_prompts(state, run_at);
-- Une seule reprise en attente par session.
CREATE UNIQUE INDEX scheduled_prompts_one_resume ON scheduled_prompts(session_id)
  WHERE kind = 'resume' AND state = 'pending';

-- Événements locaux pour le résumé d'absence (jamais envoyés ailleurs).
CREATE TABLE activity_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         INTEGER NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('question', 'done', 'error', 'pr', 'ci')),
  subject    TEXT NOT NULL,
  session_id TEXT
);
CREATE INDEX activity_log_at ON activity_log(at);

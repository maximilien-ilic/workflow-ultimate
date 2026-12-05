-- Sans AUTOINCREMENT, SQLite réattribue l'id de la dernière ligne supprimée : une action retardée visait alors un autre prompt.
-- Les files existantes sont copiées telles quelles (ids, ordre, session).
CREATE TABLE agent_prompt_queue_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  body TEXT NOT NULL
);

INSERT INTO agent_prompt_queue_new (id, session_id, position, body)
  SELECT id, session_id, position, body FROM agent_prompt_queue;

DROP TABLE agent_prompt_queue;

ALTER TABLE agent_prompt_queue_new RENAME TO agent_prompt_queue;

CREATE INDEX agent_prompt_queue_session ON agent_prompt_queue (session_id, position);

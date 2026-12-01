CREATE TABLE agent_bubbles (
  id INTEGER PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('note', 'rappel', 'bravo', 'pensée')),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 60)
);

CREATE INDEX agent_bubbles_session ON agent_bubbles (session_id, id);

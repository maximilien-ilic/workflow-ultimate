-- Modèle, effort et taille choisis au lancement, et nombre de réessais de la tâche (#363).
-- Additive et indépendante de 011 : elle ne touche que agent_sessions, créée par 002.
ALTER TABLE agent_sessions ADD COLUMN model TEXT;
ALTER TABLE agent_sessions ADD COLUMN effort TEXT;
ALTER TABLE agent_sessions ADD COLUMN size TEXT;
ALTER TABLE agent_sessions ADD COLUMN retries INTEGER NOT NULL DEFAULT 0;

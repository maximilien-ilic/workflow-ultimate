-- Historique des exécutions programmées (#704) : début de l'envoi, fin du tour de l'agent et résultat.
-- Un envoi « sent » sans `ended_at` est en cours ; `result` dit comment le tour de l'agent s'est terminé.
ALTER TABLE scheduled_prompts ADD COLUMN started_at INTEGER; -- ms epoch, début de l'envoi
ALTER TABLE scheduled_prompts ADD COLUMN ended_at INTEGER;   -- ms epoch, fin de l'envoi échoué ou du tour de l'agent
ALTER TABLE scheduled_prompts ADD COLUMN result TEXT CHECK (result IN ('done', 'error', 'interrupted'));

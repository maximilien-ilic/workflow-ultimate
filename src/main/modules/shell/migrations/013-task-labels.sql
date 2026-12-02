-- Labels GitHub de l'issue importée, en JSON (#363) : la taille d'une tâche s'en déduit en partie.
ALTER TABLE tasks ADD COLUMN github_labels TEXT;

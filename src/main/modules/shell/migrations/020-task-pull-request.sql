-- PR fusionnée d'une tâche terminée et dernier état CI connu : le tableau les relit sans appel GitHub.
-- Additive et nullable : les tâches existantes restent à NULL.
ALTER TABLE tasks ADD COLUMN pr_number INTEGER;
ALTER TABLE tasks ADD COLUMN pr_ci TEXT;

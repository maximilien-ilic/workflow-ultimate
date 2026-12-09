-- Projet qui a produit l'événement : deux dépôts peuvent partager branche et numéro de PR.
-- Additive et nullable : les événements existants restent sans projet.
ALTER TABLE activity_log ADD COLUMN project_id TEXT;

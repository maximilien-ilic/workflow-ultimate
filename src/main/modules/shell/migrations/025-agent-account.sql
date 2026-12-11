-- Compte choisi au lancement (#692) : une reprise relance le CLI avec le même dossier de config.
-- Additive : NULL garde le compte par défaut du CLI, comme avant.
ALTER TABLE agent_sessions ADD COLUMN account TEXT;

-- L'identifiant d'une entrée supprimée ne doit plus être réattribué : une vue périmée ne peut pas supprimer une autre entrée.
CREATE TABLE prompt_history_new (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, created INTEGER NOT NULL);
INSERT INTO prompt_history_new(id, body, created) SELECT id, body, created FROM prompt_history;
DROP TABLE prompt_history;
ALTER TABLE prompt_history_new RENAME TO prompt_history;

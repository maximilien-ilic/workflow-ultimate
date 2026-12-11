-- Portes de décision (#697) : un worker attend le choix de l'humain parmi des options.
-- Le run du worker, s'il en a un, se lit par `run_workers`.
-- open : la tâche est bloquée ; sending : le choix part par la file de prompts de l'agent ;
-- decided : le choix lui a été remis. Un envoi en échec rouvre la porte.
CREATE TABLE decision_gates (
  id INTEGER PRIMARY KEY,
  worker_id INTEGER NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  options TEXT NOT NULL, -- tableau JSON de libellés
  status TEXT NOT NULL CHECK (status IN ('open', 'sending', 'decided')),
  choice TEXT,
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);

CREATE INDEX decision_gates_status ON decision_gates (status, id);
-- Une seule porte ouverte ou en cours d'envoi par worker : la base garantit la règle.
CREATE UNIQUE INDEX decision_gates_one_pending ON decision_gates (worker_id) WHERE status IN ('open', 'sending');

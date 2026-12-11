-- Portes de décision (#697) : un worker attend le choix de l'humain parmi des options.
-- Le run du worker, s'il en a un, se lit par `run_workers`.
-- open : la tâche est bloquée ; decided : le choix a été remis à l'agent par sa file de prompts.
CREATE TABLE decision_gates (
  id INTEGER PRIMARY KEY,
  worker_id INTEGER NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  options TEXT NOT NULL, -- tableau JSON de libellés
  status TEXT NOT NULL CHECK (status IN ('open', 'decided')),
  choice TEXT,
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);

CREATE INDEX decision_gates_status ON decision_gates (status, id);
CREATE INDEX decision_gates_worker ON decision_gates (worker_id, status);

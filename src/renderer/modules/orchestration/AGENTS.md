# Orchestration · renderer

- `TaskBoard.tsx` affiche le tableau et permet de déplacer une carte au clavier en gardant son focus. Préservez la saisie lors d’un refus d’enregistrement.
- `TaskPlanner.tsx` sépare la proposition de plan de l’ajout au tableau. L’utilisateur peut modifier ou retirer des tâches avant validation.
- Après le build, lancez `npm run test:e2e -- task-board.spec.ts task-planner.spec.ts`.
- `Mission.tsx` affiche le fichier du projet en texte brut et les tâches « En cours » comme quêtes. Après le build, lancez `npm run test:e2e -- mission.spec.ts`.
- `WorkerPanel.tsx` relit les workers à chaque événement d’agent. Après le build, lancez `npm run test:e2e -- workers.spec.ts`.
- `RunPanel.tsx` relit les runs à chaque événement `runs:changed` et garde la réponse saisie après un refus. Après le build, lancez `npm run test:e2e -- runs.spec.ts`.
- `DecisionGates.tsx` affiche les portes ouvertes dans le tableau (projet courant) et l'Accueil (tous les projets), relues à chaque `gates:changed`. Après le build, lancez `npm run test:e2e -- decision-gates.spec.ts`.

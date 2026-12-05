# Orchestration · renderer

- `TaskBoard.tsx` affiche le tableau et permet de déplacer une carte au clavier en gardant son focus. Préservez la saisie lors d’un refus d’enregistrement.
- `TaskPlanner.tsx` sépare la proposition de plan de l’ajout au tableau. L’utilisateur peut modifier ou retirer des tâches avant validation.
- Après le build, lancez `npm run test:e2e -- task-board.spec.ts task-planner.spec.ts`.

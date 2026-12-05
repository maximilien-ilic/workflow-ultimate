# Orchestration · main

- `task-dispatch.ts` associe une session à la tâche après le lancement. `task-transitions.ts` suit les PR et `queue.ts` attend une place avant de lancer une tâche.
- `agent-queue.ts` traite la file SQLite des prompts par session, un seul prompt par fin de tour. Conservez les prompts en file pendant une attente ou une erreur.
- Tests ciblés depuis la racine avec `npm test -- src/main/modules/orchestration`.

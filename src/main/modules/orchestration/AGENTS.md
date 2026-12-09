# Orchestration · main

- `task-dispatch.ts` associe une session à la tâche après le lancement. `task-transitions.ts` suit les PR et `queue.ts` attend une place avant de lancer une tâche.
- `agent-queue.ts` traite la file SQLite des prompts par session, un seul prompt par fin de tour. Conservez les prompts en file pendant une attente ou une erreur.
- Tests ciblés depuis la racine avec `npm test -- src/main/modules/orchestration`.
- `mission.ts` lit `docs/MISSION.md` sans suivre de lien symbolique. `readMissionBoss` calcule à part la vie du boss depuis le jalon GitHub, pour ne pas retarder le texte local. Il reprend le titre de la dernière lecture du texte, pour que le boss corresponde au texte affiché. Une erreur de `gh` donne un boss null, jamais une erreur pour le panneau.

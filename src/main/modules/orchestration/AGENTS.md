# Orchestration · main

- `task-dispatch.ts` associe une session à la tâche après le lancement. `task-transitions.ts` suit les PR et `queue.ts` attend une place avant de lancer une tâche.
- `agent-queue.ts` traite la file SQLite des prompts par session, un seul prompt par fin de tour. Conservez les prompts en file pendant une attente ou une erreur.
- Tests ciblés depuis la racine avec `npm test -- src/main/modules/orchestration`.
- `mission.ts` lit `docs/MISSION.md` sans suivre de lien symbolique. `readMissionBoss` calcule à part la vie du boss depuis le jalon GitHub, pour ne pas retarder le texte local. Il reprend le titre de la dernière lecture du texte, pour que le boss corresponde au texte affiché. Une erreur de `gh` donne un boss null, jamais une erreur pour le panneau.
- `workers.ts` suit les essais d’un worker : l’état de la session fait celui de son dernier essai, sauf après un arrêt demandé ou la fermeture de son terminal par une relance. La sortie est capturée par terminal dès le lancement, puis enregistrée à chaque changement d’état et à la sortie du processus. Les runs et les portes de décision (#697) se rattachent à `workers.id`.
- `runs.ts` gère les runs et leurs questions : l'agent qui demande attend dans une promesse jusqu'à la réponse ou au délai, qui escalade à l'humain. Une réponse tardive passe par la file de prompts de la session courante du worker. Les délais ne survivent pas au redémarrage : une question en attente y est escaladée.
- `gates.ts` gère les portes de décision : un worker en ouvre une par la CLI (`gate`), seul l'humain la tranche par `gates:decide`. Le choix part par la file de prompts de la session courante du worker ; si elle refuse, la porte se rouvre. N'ajoutez jamais de commande CLI qui tranche une porte.

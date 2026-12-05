# Projects · main

- `git-env.ts` centralise l’environnement Git et la désactivation ponctuelle de `core.fsmonitor` pour les lectures locales. Testez les opérations Git avec de vrais dépôts temporaires.
- `orca-import.ts` découvre les profils sans modifier les fichiers Orca. `orca-import-ipc.ts` revérifie les chemins auprès de Git avant de les proposer.
- Tests ciblés depuis la racine avec `npm test -- src/main/modules/projects`.

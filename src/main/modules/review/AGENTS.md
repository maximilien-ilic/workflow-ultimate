# Review · main

- `commit.ts` protège l’index réel avec `index.lock` et le remplace après le commit. Le push peut vérifier que le nom de branche attendu correspond à HEAD.
- `checkpoints.ts` utilise un index temporaire et des références dédiées. Une restauration conserve l’index réel et protège les fichiers ignorés. `checkpoints-ipc.ts` bloque les restaurations pendant un tour d’agent.
- Tests ciblés depuis la racine avec `npm test -- src/main/modules/review`.
- `reviewer.ts` transmet vision et anti-vision comme données et demande les constats « Anti-vision : ». Un jeton dans `docs/MISSION.md` bloque la relecture comme pour la spec.

# Knowledge · main

- `ipc.ts` relie les commandes au projet et `knowledge-map.ts` gère la file. Conservez une seule construction en cours et les règles de partage des demandes manuelles et automatiques. `graphify.ts` lance les commandes.
- Gardez la sortie hors du dépôt, y compris si un lien symbolique y ramène. Les reconstructions automatiques utilisent une copie de la branche distante par défaut. L’ancienne carte reste en place (`graphify-out.old`) jusqu’à ce que la nouvelle la remplace ; après un plantage, la lecture et la construction suivantes la remettent en place.
- Tests ciblés depuis la racine avec `npm test -- src/main/modules/knowledge`.

# Shell · main

- `window.ts` configure les fenêtres et `ipc.ts` valide les requêtes des frames autorisés. `external-links.ts` applique la politique d’ouverture des liens.
- Toute migration dans `migrations/` suit la séquence de versions lue par `db.ts`. `paths.ts` fournit les chemins XDG avec leurs replis.
- `reminders.ts` décide des rappels (délais dans `shared/reminders.ts`, réglables et désactivables) ; `agent-desktop.ts` les affiche.
- `cli.ts` lit la commande et interroge l'instance lancée ; `cli-server.ts` valide la requête et répond en JSON (lecture seule, sauf `browser …` délégué à `browser/agent.ts`).
- Tests ciblés depuis la racine avec `npm test -- src/main/modules/shell`.

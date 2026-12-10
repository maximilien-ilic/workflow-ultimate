# Browser · main

- `policy.ts` décide des navigations : serveurs locaux et origines ouvertes explicitement, rien d'autre. `views.ts` crée les `WebContentsView` sandboxées, sans preload, une session par projet, et refuse popups, permissions et téléchargements.
- Ne jamais ajouter de preload ni de pont IPC aux vues web : la page affichée n'est pas de confiance.
- Tests ciblés depuis la racine avec `npm test -- src/main/modules/browser`.

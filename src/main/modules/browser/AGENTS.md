# Browser · main

- `policy.ts` décide des navigations : serveurs locaux et origines ouvertes explicitement, rien d'autre. `views.ts` crée les `WebContentsView` sandboxées, sans preload, une session par projet, et refuse popups, permissions et téléchargements. Chaque requête `browser:*` doit nommer l'onglet et le projet qui l'a ouvert.
- `agent.ts` exécute les commandes `browser …` de la CLI pour le projet de la session de l'agent, via `webContents.debugger` (jamais de port de débogage), avec les règles d'origine de `policy.ts`.
- `pick.ts` laisse l'utilisateur désigner un élément avec l'inspecteur CDP (`Overlay`) et rend ref, sélecteur, texte et capture ; aucun script persistant dans la page. Il supprime la capture d'un brouillon annulé, remplacé, dont l'onglet se ferme ou resté ouvert à la sortie, sauf si une note acceptée par la file la cite.
- Ne jamais ajouter de preload ni de pont IPC aux vues web : la page affichée n'est pas de confiance.
- Tests ciblés depuis la racine avec `npm test -- src/main/modules/browser`.

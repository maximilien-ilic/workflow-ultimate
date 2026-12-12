# Browser · renderer

- `browser-store.ts` garde les onglets par worktree et convertit l'adresse saisie. `BrowserView.tsx` envoie au main les bornes de sa zone d'affichage : la vue web est native et passe par-dessus le DOM. `overlay.ts` la masque pendant un dialogue ou un menu de l'appli et rejoue les raccourcis relayés par le main.
- `ElementNote.tsx` gère aussi la sélection au clavier (Tab, flèches, Entrée) et envoie la note sur un élément (`element-note.ts` compose le message) à un agent du worktree par `agentQueue:sendMany`.
- Après le build, lancez `npm run test:e2e -- browser.spec.ts`.

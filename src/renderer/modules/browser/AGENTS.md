# Browser · renderer

- `browser-store.ts` garde les onglets par worktree et convertit l'adresse saisie. `BrowserView.tsx` envoie au main les bornes de sa zone d'affichage : la vue web est native et passe par-dessus le DOM. `overlay.ts` la masque pendant un dialogue ou un menu de l'appli et rejoue les raccourcis relayés par le main.
- Après le build, lancez `npm run test:e2e -- browser.spec.ts`.

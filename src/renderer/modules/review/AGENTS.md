# Review · renderer

- `ReviewView.tsx` affiche le diff Monaco en lecture seule et libère les modèles quand les versions changent. `monaco.ts` synchronise le thème du diff.
- `FileTab.tsx` ouvre un fichier du worktree dans un éditeur Monaco (lecture seule, puis « Modifier »). `file-tabs.ts` gère la liste des onglets de `ReviewView`. Le main lit et écrit via `worktree-files.ts` (sans lien symbolique).
- `Checkpoints.tsx` demande une confirmation avant de restaurer un point et affiche l’avertissement du main sur les changements non enregistrés.
- Tests ciblés depuis la racine avec `npm test -- src/renderer/modules/review`. Après le build, lancez `npm run test:e2e -- review.spec.ts checkpoints.spec.ts`.

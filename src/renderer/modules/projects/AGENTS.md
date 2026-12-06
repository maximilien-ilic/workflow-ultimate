# Projects · renderer

- `workspace.ts` gère la sélection, les worktrees récents et les instantanés Git. Gardez les références du store stables lorsque les données d’un projet restent identiques.
- `OrcaImportDialog.tsx` affiche l’aperçu et transmet la sélection confirmée au main.
- Tests ciblés depuis la racine avec `npm test -- src/renderer/modules/projects`. Après le build, lancez `npm run test:e2e -- orca-import.spec.ts project-picker.spec.ts`.

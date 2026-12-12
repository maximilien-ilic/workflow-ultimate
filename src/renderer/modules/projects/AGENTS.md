# Projects · renderer

- `workspace.ts` gère la sélection, les worktrees récents et les instantanés Git. Gardez les références du store stables lorsque les données d’un projet restent identiques.
- `OrcaImportDialog.tsx` affiche l’aperçu et transmet la sélection confirmée au main.
- `ProjectRestructure.tsx` s’ouvre depuis le bilan : aucune ligne n’est cochée par défaut et rien n’est écrit avant « Appliquer ». Après une erreur (carte expirée, base modifiée), le bouton « Relancer l’analyse » produit une carte neuve, toute décochée.
- `ProjectInit.tsx` (dossier sans dépôt) et `ProjectNew.tsx` (« Nouveau projet… ») proposent, le main refuse tout dépôt imbriqué non confirmé. E2E : `project-create.spec.ts`.
- `WorkspaceLinks.tsx` (#703) : lier une PR ou une issue au worktree sélectionné, monté avec une clé par worktree ; la palette ouvre le formulaire (« … · Lier une PR ou une issue ») et retire un lien (« … · Délier … »). E2E : `workspace-links.spec.ts`.
- Tests ciblés depuis la racine avec `npm test -- src/renderer/modules/projects`. Après le build, lancez `npm run test:e2e -- orca-import.spec.ts project-picker.spec.ts`.
- `ProjectCleanup.tsx` (#705) : aperçu des worktrees à nettoyer, sélection puis « Supprimer » ; un worktree avec changements non commités n'est pas sélectionnable. E2E : `project-cleanup.spec.ts`.

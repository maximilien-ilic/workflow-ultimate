# Projects · main

- `git-env.ts` centralise l’environnement Git et la désactivation ponctuelle de `core.fsmonitor` pour les lectures locales. Testez les opérations Git avec de vrais dépôts temporaires.
- `orca-import.ts` découvre les profils sans modifier les fichiers Orca. `orca-import-ipc.ts` revérifie les chemins auprès de Git avant de les proposer.
- `restructure-*.ts` : `-plan` lance l’agent en lecture seule dans une copie détachée de la révision de base (jamais dans le checkout), `-map` valide la carte et réécrit les référents, `-apply` écrit sur une branche neuve. Chaque ligne est revérifiée contre la révision de base ; jamais de `rm`, `_archive/` à la place.
- Tests ciblés depuis la racine avec `npm test -- src/main/modules/projects`.
- Le bilan (`project-audit.ts`) lit la base par groupes bornés (`entryModes`), jamais un processus Git par candidat.
- `workspace-links.ts` (#703) : PR et issues GitHub liées à un worktree ; l'URL canonique (`shared/workspace-link.ts`) est la clé de la palette et de `worktrees find`. Oubliez les liens quand l'appli supprime un worktree.
- `createWorktree` (`worktrees.ts`) place les worktrees dans `<workspaces>/<projet>`, sinon dans `<workspaces>/.workflow-ultimate-worktrees/<projet>` si ce dossier est dans un dépôt (`insideCheckout`). Si le repli y est aussi, il lève une erreur : ne jamais créer de worktree dans un dépôt.
- `project-create.ts` (#578) : `git init -b main` et gabarit non suivi, jamais de commit ni d'écrasement. Tester avec de vrais dépôts temporaires : `npm test -- src/main/modules/projects/project-create`.
- `worktree-cleanup.ts` (#705) : le main recalcule les candidats à la confirmation et ne supprime que le worktree (jamais la branche, jamais un worktree non propre). Tester avec de vrais dépôts : `npm test -- src/main/modules/projects/worktree-cleanup`.

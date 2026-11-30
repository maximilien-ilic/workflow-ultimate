# Changelog

Les changements notables de Workflow Ultimate sont consignés dans ce fichier.
Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et les versions suivent [SemVer](https://semver.org/lang/fr/).

## [Non publié]

## [1.0.0]

<!-- Ajouter la date au format AAAA-MM-JJ lors de la publication. -->

### Ajouté

#### M0 — Fondations

- Application Electron avec React et TypeScript. Communications IPC typées et validées.
- Stockage local SQLite avec migrations.
- Vérifications automatiques et tests Electron en CI.
- Distribution Linux en AppImage et en paquet pacman, avec entrée de bureau.

#### M1 — Projets et terminaux

- Registre de projets, état Git et gestion des worktrees depuis la barre latérale.
- Import sélectif des projets et worktrees Orca en lecture seule.
- Terminaux en onglets et panneaux divisés, avec recherche et restauration du scrollback.
- Restauration de la disposition, palette de commandes et sélecteur rapide de projets et worktrees.
- Instance unique et raccourci global KDE pour afficher ou masquer la fenêtre.

#### M2 — Agents

- Lancement et reprise de Claude Code et Codex. Les hooks transmettent les changements d’état.
- Onglets d’agent, vue d’ensemble et navigation vers le prochain agent en attente.
- Lancement rapide depuis KDE. Badge dans le tray et notifications cliquables.

#### M3 — Revue et Git

- Diff Monaco par rapport à la base du worktree et navigation entre les fichiers.
- Commentaires sur les lignes du diff et envoi groupé à un agent.
- Commit des fichiers sélectionnés, push et suivi de la CI. Les brouillons de pull requests survivent à un crash du renderer.

#### M4 — Orchestration

- Tableau Kanban par projet et synchronisation des issues GitHub.
- Envoi d’une tâche à un agent dans un worktree dédié, avec file d’attente et limite de simultanéité.
- Réessai après un échec et suivi automatique des tâches selon l’état de la pull request.

#### M5 — Stabilité et finitions

- Thèmes clair et sombre, option de suivi du thème KDE et composants d’interface communs.
- Audit d’accessibilité des vues Electron et améliorations de la navigation au clavier.
- Restauration de la fenêtre après un crash du renderer et tests de reprise.
- Banc de démarrage et chargement du terminal à la demande.
- Journaux locaux, page Diagnostic et recette Arch pour installer l’AppImage.

### Corrigé

- **M1** — Création de worktrees depuis les tickets du dépôt, signalement des projets inaccessibles et rafraîchissement Git avec moins de blocages.
- **M1** — Restauration plus fiable des terminaux, caractères Unicode préservés dans l’historique et raccourcis d’onglets et de volets personnalisables.
- **M2** — Sessions retrouvées après redémarrage, recherche et lancement d’agents depuis la palette, notifications filtrées.
- **M3** — Navigation au clavier pendant le chargement du diff, traitement des fichiers volumineux et suivi des PR par branche exacte.
- **M4** — Provenance des issues préservée, file d’attente relancée quand une place se libère et focus conservé lors du déplacement des cartes.
- **M5** — Focus rendu à la fermeture des panneaux et du sélecteur, descriptions des worktrees et états d’agents plus lisibles.

### Sécurité

- **M0** — Fichiers SQLite réservés à l’utilisateur. Contrôles renforcés sur les permissions du renderer, les frames et les canaux IPC.

[Non publié]: https://github.com/maximilien-ilic/workflow-ultimate/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/maximilien-ilic/workflow-ultimate/releases/tag/v1.0.0

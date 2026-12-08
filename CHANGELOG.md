# Changelog

Les changements notables de Workflow Ultimate sont consignés dans ce fichier.
Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et les versions suivent [SemVer](https://semver.org/lang/fr/).

## [Non publié]

## [1.0.0] - 2026-12-08

### Ajouté

#### M0 — Fondations

- Application Electron avec React et TypeScript. Communications IPC typées et validées.
- Stockage local SQLite avec migrations.
- Vérifications automatiques et tests Electron en CI.
- Distribution Linux en AppImage et en paquet pacman, avec entrée de bureau.
- Licence MIT fournie dans l’AppImage et le paquet pacman natif, et installée par le PKGBUILD Arch.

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

#### Interface et thèmes

- Thèmes Lac Rouge (jour, nuit et ville de nuit) avec création, duplication, édition en direct, import et export JSON de thèmes personnels.
- Atelier en tuiles, espaces Diff, Tâches et Thèmes numérotés dans la barre, accueil et vue des agents en cartes.
- Ville 3D des agents, avec mascottes, badges, bulles de texte et neige. Elle affiche l’activité des agents Claude Code (seule la catégorie d’activité est transmise par le hook) : les tests animent l’observatoire et la revue allume le faisceau du phare.
- Moteur d’effets et huit thèmes à effet (Sakura, Aurore, Synthwave, Phosphore, Abysses, Braises, Pluie néon et Automne). L’effet et son intensité se règlent dans l’espace Thèmes.
- Habillages Néon, Verre, Plan d’architecte et HUD.
- Icônes Lucide sur les commandes et les états d’agent.

#### Agents et prompts

- Crédits de Codex (serveur local) et de Claude Code (barre d’état fournie par l’appli seulement si l’utilisateur n’en a pas), reprise automatique à l’heure annoncée, prompts programmés et résumé d’absence.
- Points de reprise d’un agent dans une référence Git cachée : liste, diff avec l’état actuel et restauration après confirmation.
- Choix du modèle et de l’effort selon la taille de la tâche, modifiable dans les réglages.
- Composeur de prompts avec six modèles, contextes joints, réponses rapides et historique local à conservation réglable.
- Mémoire de projet dans un coffre Markdown compatible Obsidian, avec recherche locale et notes jointes au prompt dans un budget choisi.
- Carte graphify du projet, construite et ouverte depuis la palette, reconstruite en arrière-plan quand la PR liée est fusionnée.

#### Orchestration

- Agent planificateur qui découpe un objectif en tâches, à valider avant leur ajout à « À faire ».
- File « quand il a fini », envoi à plusieurs agents et recettes, avec « Corriger cette erreur » depuis la CI ou le terminal.
- Dossier par tâche (`specs/NNN-slug/` avec spec, plan et progression), dont la progression s’affiche sur la carte.

#### Revue et Git

- Relecture croisée : l’autre agent relit le diff en lecture seule et ses constats validés se joignent aux commentaires envoyés à l’agent.
- Garde-fous avant commit et push : secrets, fichiers `.env`, ajouts de plus de 5 Mo et tests désactivés, avec une confirmation distincte par opération signalée.
- Fusion d’une PR depuis le panneau de contexte, quand la CI est verte et la PR fusionnable.

#### Projets

- Gabarit minimal pour un nouveau projet (`AGENTS.md`, `CLAUDE.md`, `docs/SPEC.md` et hook de test avant commit), appliqué sur une branche dédiée.
- Bilan de structure d’un projet en lecture seule, avec corrections en un clic.
- Restructuration d’un projet existant par un agent guidé par la méthode ICM, ligne par ligne après validation.
- « Nouveau projet… » et initialisation de Git depuis l’appli.

#### Recherche, terminaux et notifications

- Recherche dans toutes les sessions avec ripgrep depuis la palette (préfixe `?`), dans les journaux Claude Code et Codex et le scrollback sauvegardé.
- Ouverture du serveur de dev local dans le navigateur système depuis un bouton sous les onglets.
- Notifications ntfy pour les attentes de réponse et les fins en erreur quand la fenêtre n’a pas le focus.
- Notification d’un agent en erreur quand la fenêtre n’a pas le focus.
- Actions « Nouvel agent » et « Vue d’ensemble » dans le lanceur `.desktop`.

### Modifié

- Le terminal désactive les images Sixel et iTerm, dont les décodeurs WebAssembly sont bloqués par la CSP du renderer.
- Le composeur ne défile plus horizontalement avec un nom de branche long. La revue garde un diff d’au moins 240 px et sa barre de commit, confirmations comprises, reste collée en bas du panneau.
- Les worktrees sont créés hors des dépôts.

### Corrigé

- **M0** — Le paquet pacman natif déclare sa dépendance à Git.
- **M1** — Création de worktrees depuis les tickets du dépôt, signalement des projets inaccessibles et rafraîchissement Git avec moins de blocages.
- **M1** — Restauration plus fiable des terminaux, caractères Unicode préservés dans l’historique et raccourcis d’onglets et de volets personnalisables.
- **M1** — « Nouveau terminal » et Ctrl+Maj+T ouvrent le premier onglet dans le worktree sélectionné, ou reprennent le dossier de l’onglet actif. Ctrl+Maj+V colle une seule fois.
- **M2** — Sessions retrouvées après redémarrage, recherche et lancement d’agents depuis la palette, notifications filtrées.
- **M2** — Libellés d’état visibles dans les onglets et glyphes plus lisibles dans la vue d’ensemble. Le point « travaille » pulse deux fois et respecte le réglage de mouvement réduit.
- **M3** — Navigation au clavier pendant le chargement du diff, traitement des fichiers volumineux et suivi des PR par branche exacte.
- **M3** — Les brouillons de PR longs conservent la ligne `Closes #n`. Le diff suit à chaud le thème clair ou sombre et les couleurs KDE.
- **M4** — Provenance des issues préservée, file d’attente relancée quand une place se libère et focus conservé lors du déplacement des cartes.
- **M5** — Focus rendu à la fermeture des panneaux et du sélecteur, descriptions des worktrees et états d’agents plus lisibles.
- Codex passe à « travaille » dès le premier prompt, le renderer se recharge après un SIGKILL et les alertes ntfy en attente gardent leur configuration d’origine.

### Sécurité

- **M0** — Fichiers SQLite réservés à l’utilisateur. Contrôles renforcés sur les permissions du renderer, les frames et les canaux IPC.
- **M0** — Les paquets Linux refusent de démarrer quand le sandbox Chromium est désactivé et en indiquent la cause.
- Le diff n’est pas envoyé au relecteur s’il contient des secrets, les agents reçoivent un environnement minimal et les avis `npm audit` compatibles sont corrigés.
- Le coffre de mémoire refuse les liens symboliques et filtre les motifs connus de secrets et de données personnelles.

[Non publié]: https://github.com/maximilien-ilic/workflow-ultimate/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/maximilien-ilic/workflow-ultimate/releases/tag/v1.0.0

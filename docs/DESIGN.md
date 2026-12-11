# Design : style, UX et UI

> Principe : **tout se fait au clavier, tout se voit d'un coup d'œil, rien ne bouge sans raison.**
> Même esprit que KDE (sobre, dense, configurable), mais avec une identité propre.

## 1. Principes UX

1. **Clavier d'abord.** Chaque action passe par la palette (Ctrl+Shift+P). La souris reste possible, jamais obligatoire.
2. **L'attention va à ce qui attend.** Un agent bloqué sur une question est l'info la plus importante de l'écran : badge, son discret (désactivable), entrée en tête de liste.
3. **Pas de modale bloquante** pour les actions courantes : on utilise des panneaux latéraux et des toasts avec « Annuler ».
4. **État toujours visible** : branche, fichiers modifiés, agent en cours, CI. Pas besoin d'ouvrir quoi que ce soit pour savoir où on en est.
5. **Densité réglable** : `compacte` (par défaut) ou `confortable`, dans Thèmes › Fond et tuiles. La densité confortable passe `--space` de 4 à 5 px et `--gap` de 10 à 14 px ; aucune vue ne doit alors afficher de barre de défilement ou de violation d’accessibilité en plus.
6. **Mode Focus** : Ctrl+Shift+M (réglable ; Ctrl+Shift+Z est le « rétablir » des champs de texte, Ctrl+Shift+F la recherche du terminal) masque la barre, le dock, les panneaux, les onglets, la proposition de gabarit ouverte (elle revient à la sortie ; la commande « Proposer le gabarit du projet » quitte le mode pour l’afficher, et une proposition automatique n’est comptée comme proposée qu’une fois affichée) et les autres volets pour ne laisser que le terminal actif, avec son en-tête d’agent. La palette reste ouverte par Ctrl+Shift+P. La sortie se fait par le même raccourci, par le bouton « Quitter le mode Focus » au-dessus du terminal (la souris reste possible), par Échap hors du terminal (dans le terminal, Échap reste transmis à l’agent), ou en changeant d’espace. Pendant le mode, les fins des autres agents sont retenues et livrées en une seule notification à la sortie, ou à la fermeture de la fenêtre ; les attentes de réponse et les erreurs passent toujours.
7. **Réversible** : supprimer un worktree avec des changements non commités demande confirmation ; tout le reste peut s'annuler.

## 2. Disposition

Le logo de Lac Rouge dans la barre du haut ouvre l’Accueil. La barre affiche les espaces numérotés Atelier, Diff, Tâches, Mission, Ville, Mémoire et Thèmes, le fil projet ▸ branche et les compteurs d’agents. Le dock à gauche rassemble les commandes et les actions de l’atelier. Le fond est peint sur une petite toile puis agrandi, avec un grain léger. Les tuiles translucides laissent apparaître le fond dans les interstices et à travers leur surface.

- **Accueil** : sans terminal ou depuis la commande de la palette, l’Atelier affiche les agents en attente et les sessions reprenables à gauche, les projets récents et les actions avec leurs raccourcis actifs à droite. Les tuiles s’empilent si l’espace manque. Une tuile « Décisions en attente » liste les portes de décision ouvertes, un bouton par option. « Répondre » donne le focus au terminal. Deux tuiles ajoutent les crédits de chaque agent (niveau, fenêtres, reprise à l’heure annoncée) et les prompts programmés, avec leurs envois manqués signalés. Au retour après une absence, un encart « Pendant votre absence » apparaît en bas à droite. Le matin, une tuile pleine largeur « Briefing du matin » (travail des agents, boss avec sa jauge, trois quêtes proposées) précède les autres jusqu’à « Briefing lu ». « Bilan du soir », dans l’en-tête quand un projet est sélectionné, ouvre la même tuile pour l’aperçu du bilan (fait, bloqué, levier) et donne le focus à son titre ; « Écrire dans la note du jour » valide l’écriture.
- **Atelier** : les projets, worktrees et agents occupent la colonne de gauche. Chaque worktree affiche son état Git à droite du nom avec les signes ~ (modifié), + (indexé), ? (non suivi), ↑ (avance) et ↓ (retard). Les actions destructives sont dans le menu « Plus d’actions ». Les terminaux remplissent la zone centrale. Les agents affichent leur état, leur nom et leur branche dans l’en-tête de leur volet. Le panneau de contexte conserve les contrôles de PR et de CI. Les deux panneaux se redimensionnent et se masquent avec les raccourcis existants.
- **Diff** : la liste de fichiers réserve 250 px lorsque la largeur le permet. Monaco occupe le reste. Les commentaires et le commit restent accessibles dans la même vue.
- **Tâches** : les colonnes occupent la hauteur disponible et signalent la destination d’une carte glissée. Les boutons de déplacement gardent le focus sur la carte au clavier. Les badges de ticket, de branche, de PR et de CI reprennent les données connues. La file d’attente se déplie depuis la barre du haut. « Découper un objectif » ouvre un panneau sous la barre : objectif, agent et modèle, puis la liste des tâches proposées, modifiables et retirables, avec un bouton de validation explicite.
- **Mission** : vision, anti-vision, mission, boss du mois et quêtes du jour sont des cartes en grille. La barre de vie du boss est une `progress` accessible, à la couleur d’accent, accompagnée du nombre de tickets ouverts. Sans `docs/MISSION.md`, la vue affiche le modèle à créer.
- **Ville** : l’île, les mascottes et leur liste occupent un espace dédié (voir §8). Chaque mascotte porte un badge (pastille de métier rouge pour Claude Code, bleue pour Codex, nom, métier, état) surmonté d’une bulle : blanche pour une note ou la phrase automatique, jaune pour un rappel, verte pour un bravo, en italique pour une pensée.
- **Thèmes** : les palettes et l’éditeur sont accessibles depuis la barre du haut.
- Échap depuis Diff, Tâches, Ville ou Thèmes ramène à l’Atelier. Les fenêtres d’action, comme la palette, se ferment en premier.
- La tuile active reçoit un contour dégradé de l’accent au bleu. Le fond du terminal reste translucide à 74 % par défaut (70–100 %) et les panneaux à 78 % (74–100 %). Le texte reste opaque en WebGL et avec le rendu de repli.
- **Vue d’ensemble** (Ctrl+Shift+A) : les agents ouverts dans une grille de cartes avec portrait, état, durée et aperçu des cinq dernières lignes du terminal. La carte d’un agent en attente a un contour d’avertissement.
- Le titre reste dans la fenêtre système. Les versions figurent dans le rapport du diagnostic.

## 3. États des agents (langage visuel unique)

| État | Icône Lucide | Couleur (token) | Comportement |
|---|---|---|---|
| démarrage | `Circle` | `--fg-muted` | — |
| travaille | `CircleDot` (deux pulsations lentes à l’entrée dans cet état) | `--accent` | — |
| attend une réponse | `CircleHelp` | `--warn` | badge dans le tray + notification + tête de liste ; un seul rappel s’il attend trop longtemps (commande « Rappels intelligents ») |
| terminé | `Check` | `--ok` | notification si la fenêtre n'a pas le focus |
| erreur | `X` | `--danger` | notification native si la fenêtre n'a pas le focus ; un clic affiche le terminal |

La couleur n'est jamais le seul indicateur : il y a toujours l'icône et le libellé (accessibilité). Les portraits fixes reprennent l’espèce et la tenue de la ville dans la barre latérale, les onglets, les en-têtes et les notifications.

## 4. Tokens visuels

« Lac Rouge, jour » est le thème par défaut. « Lac Rouge, nuit », « Ville de nuit », « Sel » et « Crépuscule » sont fournis, ainsi que les thèmes à effet « Sakura », « Aurore », « Synthwave », « Phosphore », « Abysses », « Braises », « Pluie néon » et « Automne ». Quatre thèmes à habillage s'y ajoutent : « Néon » (sombre, fond Nuit, habillage `tube`), « Verre » (clair, fond Reflets, habillage `glass`), « Plan d’architecte » (sombre, fond Azur, habillage `blueprint`) et « HUD » (sombre, fond Nuit, étoiles, habillage `hud`). Ils suivent les mêmes règles de contraste AA que les autres thèmes fournis, et le fil projet ▸ branche y reste lisible (la branche est tronquée la première).

| Groupe | Tokens | Lac Rouge, jour |
|---|---|---|
| Surface | `panel`, `raised`, `line` | `#fffafb`, `#fbe9ed`, `#e3bcc6` |
| Texte | `fg`, `muted` | `#331820`, `#75505b` |
| Accent et liens | `accent`, `accent-fg`, `blue` | `#c11e42`, `#ffffff`, `#17658a` |
| États | `warn`, `ok`, `error` | `#875300`, `#146b4f`, `#6a2fa8` |
| Diff | `add`, `del` | `#d9f1e6`, `#fbdbe2` |
| Paysage | `sky-top`, `sky-low`, `ridge`, `salt`, `lake`, `lake-deep`, `tree` | `#3f9fc4`, `#d3eef6`, `#8fb9cf`, `#f3eeee`, `#e43255`, `#b3142f`, `#9d1f38` |

Le terminal reprend le texte, le fond et la sélection du thème. Il dérive ses 16 couleurs ANSI à partir de teintes distinctes et des tokens du thème, avec un contraste d’au moins 4,5:1 sur le fond composé des thèmes fournis, y compris à l’opacité minimale. Monaco utilise les mêmes tokens pour sa coloration syntaxique et ses marqueurs de diff. Les erreurs sont signalées par la couleur d’erreur du thème, ✕ et un libellé.

Le thème actif et les thèmes personnels sont enregistrés dans les réglages de l’application. Le choix d’un ancien profil est migré au premier lancement. À la lecture des réglages, les tokens absents prennent les valeurs du mode correspondant et les thèmes irrécupérables sont écartés individuellement. L’éditeur exporte un objet JSON avec `name`, `scheme` (`light` ou `dark`) et `colors`. Les couleurs sont au format `#RRGGBB`. `background`, `effect`, `radius` et `skin` sont facultatifs et leurs valeurs viennent des listes fermées de `theme-settings.ts`. Une valeur inconnue est ignorée. Un habillage (`skin`) est un style fourni par l’application, jamais un CSS importé ; il n’utilise ni `clip-path` ni `transform` sur les tuiles. Les thèmes fournis peuvent servir de base à un thème personnel. L’éditeur signale les combinaisons de texte sous 4,5:1. « Suivre le thème KDE » applique les couleurs KDE lisibles et conserve la palette de l’application comme repli.

- **Typo interface** : Outfit ou police système KDE (Noto Sans), 13 px.
- **Typo code/terminal** : JetBrains Mono ou Noto Sans Mono, taille réglable par terminal (Ctrl+= / Ctrl+-). Les polices sont résolues localement.
- **Icônes** : Lucide, trait de 1,5 px (règle `.lucide` de `design.css`). Elles héritent la couleur du texte ou du token d’état, ont `aria-hidden` et se placent à côté d’un libellé visible ; une icône seule garde un `aria-label`. Les tailles partagées sont définies dans `icon-size.ts` : 14 px pour les petites icônes, notamment dans les boutons avec texte, 16 px pour les commandes compactes, 18 px pour le dock et la recherche principale, et `1em` pour les états d’agent.
- **Fond** : les fonds utilisent les tokens du paysage. Ils évoluent à 10 images/s au plus et les effets à 30 images/s au plus. L’effet se place derrière les tuiles et devant la scène 3D. Les animations s’arrêtent quand la fenêtre est masquée ou quand le mouvement est réduit.
- **Mouvement** : les transitions accompagnent les changements d’état et durent 120 à 180 ms en ease-out. Le point « travaille » pulse pendant 3,6 s à l’entrée dans cet état. Le mouvement est coupé si `prefers-reduced-motion` est actif.

## 5. Raccourcis par défaut

| Action | Raccourci |
|---|---|
| Palette de commandes | Ctrl+Shift+P |
| Changer de projet / worktree | Ctrl+Shift+O |
| Nouvel agent dans le worktree courant | Ctrl+Shift+N |
| Nouveau terminal | Ctrl+Shift+T |
| Ajouter un dépôt | Ctrl+Alt+Shift+I |
| Scanner un dossier | Ctrl+Alt+Shift+F |
| Scinder le terminal verticalement / horizontalement | Ctrl+Shift+D / Ctrl+Shift+E |
| Fermer le volet de terminal actif | Ctrl+Shift+W |
| Agent suivant qui attend une réponse | Ctrl+Shift+J (Ctrl+J est un caractère utile dans un shell) |
| Vue d'ensemble des agents | Ctrl+Shift+A |
| Ouvrir le diff du worktree | Ctrl+Shift+G |
| Fichier modifié suivant / précédent (diff) | Alt+↓ / Alt+↑ |
| Tableau de tâches | Ctrl+Shift+K |
| Composer un prompt | Ctrl+Alt+Shift+K |
| Onglet n | Alt+1…9 |
| Masquer/afficher la barre latérale | Ctrl+Shift+B |
| Masquer/afficher le panneau de contexte | Ctrl+Alt+Shift+B |
| Mode Focus (terminal actif seul) | Ctrl+Shift+M |

Pour personnaliser une commande enregistrée, sélectionnez-la dans la palette puis choisissez « Modifier le raccourci ».

Dans la palette, la recherche de sessions affiche celles dont le volet est ouvert. Sélectionner une session donne le focus à son terminal. [PR #287](https://github.com/maximilien-ilic/workflow-ultimate/pull/287)

Dans un terminal, Ctrl+K, Ctrl+B et Ctrl+P restent disponibles pour readline. Ctrl+Alt+B peut aussi être reçu comme Meta+Ctrl+B par le shell. Les raccourcis applicatifs avec Ctrl utilisent Maj dans un terminal.

### Raccourcis globaux (hors fenêtre, modifiables dans Configuration système → Raccourcis)

| Action | Raccourci |
|---|---|
| Afficher/masquer Workflow Ultimate | Meta+Shift+W |
| Aller au prochain agent qui attend une réponse | Meta+Shift+J |
| Lancement rapide : petite fenêtre « prompt → agent » dans le projet actif | Meta+Shift+N |
| Vue d'ensemble des agents | Meta+Alt+A |

## 6. Accessibilité

- Contraste du texte d'au moins 4.5:1 (WCAG AA) dans tous les thèmes fournis ; on le vérifie dans les tests e2e (axe-core).
- Focus clavier toujours visible (contour `--accent` de 2 px).
- Tous les composants interactifs sont construits sur Radix (rôles ARIA, navigation au clavier).
- Réglage « Ligatures du terminal » (Thèmes › Fond et tuiles, désactivé par défaut) : les séquences de code courantes sont dessinées en ligature par la police du terminal, sans la changer (JetBrains Mono, Noto Sans Mono). Les ligatures n’existent que dans le rendu WebGL : sans WebGL, l’interrupteur ne change rien.

## 7. Intégration KDE Plasma

- Fichier `.desktop` + icône. Le menu du lanceur propose « Afficher », « Nouvel agent » et « Vue d'ensemble » (`--action <id>`, envoyé à l’instance unique). Le paquet pacman installe ce lanceur. La commande `--install-desktop` de l’AppImage enregistre son chemin réel pour les trois actions dans le menu utilisateur.
- Tray (StatusNotifierItem) avec un badge pour les agents en attente.
- Notifications freedesktop : le corps nomme le projet (comme l'alerte ntfy), pas le dossier du worktree. Elles portent les boutons d'action « Ouvrir » (affiche le terminal de l'agent) et « Répondre plus tard » (ferme la notification). Les boutons n'apparaissent que si le serveur de notifications annonce la capacité `actions` (Plasma le fait) ; sinon le clic sur la notification affiche le terminal. Une erreur d'agent notifie aussi.
- Plus tard : un runner KRunner pour ouvrir un projet ou un agent depuis Alt+Espace.

## 8. Ville des agents

- Un espace « Ville » présente l’île de Lac Rouge, ses chantiers et ses mascottes. La fiche et la liste à droite donnent l’état, la tâche liée et le worktree, avec un accès au terminal de la session.
- Les noms au-dessus des mascottes sont des boutons. Ils ouvrent la même fiche que la liste, au clic et au clavier. La liste reste disponible si WebGL est indisponible.
- Les bâtiments, le ciel et le lac suivent le thème actif à chaud. Les vêtements identifient Claude Code en rouge et Codex en bleu. L’état combine le libellé et le symbole, avec un ✕ à la couleur d’erreur du thème.
- Glisser fait pivoter la vue et la molette règle le zoom. Le bouton Recentrer rétablit la vue initiale. Le bouton Pause suspend l’animation et le mouvement réduit place les mascottes directement à leur destination.

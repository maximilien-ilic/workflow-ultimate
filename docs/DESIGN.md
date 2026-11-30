# Design : style, UX et UI

> Principe : **tout se fait au clavier, tout se voit d'un coup d'œil, rien ne bouge sans raison.**
> Même esprit que KDE (sobre, dense, configurable), mais avec une identité propre.

## 1. Principes UX

1. **Clavier d'abord.** Chaque action passe par la palette (Ctrl+Shift+P). La souris reste possible, jamais obligatoire.
2. **L'attention va à ce qui attend.** Un agent bloqué sur une question est l'info la plus importante de l'écran : badge, son discret (désactivable), entrée en tête de liste.
3. **Pas de modale bloquante** pour les actions courantes : on utilise des panneaux latéraux et des toasts avec « Annuler ».
4. **État toujours visible** : branche, fichiers modifiés, agent en cours, CI. Pas besoin d'ouvrir quoi que ce soit pour savoir où on en est.
5. **Densité réglable (après la v1)** : `compacte` (par défaut) ou `confortable`.
6. **Réversible** : supprimer un worktree avec des changements non commités demande confirmation ; tout le reste peut s'annuler.

## 2. Disposition

```
┌───────────────────────────────────────────────────────────────────────────┐
│ ◉ projet ▸ worktree ▸ branche        [Ctrl+Shift+P rechercher…]      ●2 ◐1 ✓4   │ ← barre de titre (CSD)
├──────────┬──────────────────────────────────────────────┬─────────────────┤
│ PROJETS  │ [claude ●] [codex ◐] [term] [diff]       + │ CONTEXTE        │
│ ▾ app-a  │                                              │ Tâche #12       │
│   main   │                                              │ critères ☐☐☑   │
│   feat-12│        zone de travail                       │                 │
│ ▸ app-b  │        (terminal / agent / diff / tableau)   │ Fichiers modif. │
│          │                                              │ src/a.ts  +12-3 │
│ AGENTS   │                                              │                 │
│ ● feat-12│                                              │ PR #34  CI ✓    │
│ ◐ fix-9  │                                              │                 │
├──────────┴──────────────────────────────────────────────┴─────────────────┤
│ ● 2 travaillent  ◐ 1 attend  │ app-a · feat-12 · +3 ↑1 │ CPU 12% │ ⌨ Ctrl+Shift+P │ ← barre d'état
└───────────────────────────────────────────────────────────────────────────┘
```

- Barre latérale gauche (Ctrl+Shift+B pour la masquer) : projets → worktrees, puis la liste des agents actifs.
- Zone centrale en onglets, avec des splits (Ctrl+Shift+D vertical, Ctrl+Shift+E horizontal).
- Panneau droit de contexte (Ctrl+Alt+Shift+B) : la tâche liée, les fichiers modifiés, la PR et la CI.
- Mode focus (après la v1, F11 / Ctrl+Shift+F) : seule la zone centrale reste affichée.
- **Vue d'ensemble** (Ctrl+Shift+A) : une grille de tous les agents, de tous les projets, avec l'aperçu des 5 dernières lignes de chacun.

## 3. États des agents (langage visuel unique)

| État | Icône | Couleur (token) | Comportement |
|---|---|---|---|
| démarrage | ○ | `--fg-muted` | — |
| travaille | ● (deux pulsations lentes à l’entrée dans cet état) | `--accent` | — |
| attend une réponse | ◐ | `--warn` | badge dans le tray + notification + tête de liste |
| terminé | ✓ | `--ok` | notification si la fenêtre n'a pas le focus |
| erreur | ✕ | `--danger` | notification native avec lien vers la sortie (après la v1) |

La couleur n'est jamais le seul indicateur : il y a toujours l'icône et le libellé (accessibilité).

## 4. Tokens visuels

« Lac Rouge, jour » est le thème par défaut. « Lac Rouge, nuit » et « Ville de nuit » sont fournis.

| Groupe | Tokens | Lac Rouge, jour |
|---|---|---|
| Surface | `panel`, `raised`, `line` | `#fffafb`, `#fbe9ed`, `#e3bcc6` |
| Texte | `fg`, `muted` | `#331820`, `#75505b` |
| Accent et liens | `accent`, `accent-fg`, `blue` | `#c11e42`, `#ffffff`, `#17658a` |
| États | `warn`, `ok`, `error` | `#875300`, `#146b4f`, `#6a2fa8` |
| Diff | `add`, `del` | `#d9f1e6`, `#fbdbe2` |
| Paysage | `sky-top`, `sky-low`, `ridge`, `salt`, `lake`, `lake-deep`, `tree` | `#3f9fc4`, `#d3eef6`, `#8fb9cf`, `#f3eeee`, `#e43255`, `#b3142f`, `#9d1f38` |

Le terminal reprend les couleurs de texte, de fond et d’état pour sa palette ANSI. Monaco utilise les mêmes tokens pour sa coloration syntaxique et ses marqueurs de diff. Les erreurs sont signalées par le violet, ✕ et un libellé.

Le thème actif et les thèmes personnels sont enregistrés dans les réglages de l’application. Le choix d’un ancien profil est migré au premier lancement. À la lecture des réglages, les tokens absents prennent les valeurs du mode correspondant et les thèmes irrécupérables sont écartés individuellement. L’éditeur exporte un objet JSON avec `name`, `scheme` (`light` ou `dark`) et `colors`. Les couleurs sont au format `#RRGGBB`. Les thèmes fournis peuvent servir de base à un thème personnel. L’éditeur signale les combinaisons de texte sous 4,5:1. « Suivre le thème KDE » applique les couleurs KDE lisibles et conserve la palette de l’application comme repli.

- **Typo interface** : Outfit ou police système KDE (Noto Sans), 13 px.
- **Typo code/terminal** : JetBrains Mono ou Noto Sans Mono, taille réglable par terminal (Ctrl+= / Ctrl+-). Les polices sont résolues localement.
- **Icônes** : adoption de Lucide avec la disposition en tuiles.
- **Mouvement** : les transitions accompagnent les changements d’état et durent 120 à 180 ms en ease-out. Le point « travaille » pulse pendant 3,6 s à l’entrée dans cet état. Le mouvement est coupé si `prefers-reduced-motion` est actif.

## 5. Raccourcis par défaut

| Action | Raccourci |
|---|---|
| Palette de commandes | Ctrl+Shift+P |
| Changer de projet / worktree | Ctrl+Shift+O |
| Nouvel agent dans le worktree courant | Ctrl+Shift+N |
| Nouveau terminal | Ctrl+Shift+T |
| Scinder le terminal verticalement / horizontalement | Ctrl+Shift+D / Ctrl+Shift+E |
| Fermer le volet de terminal actif | Ctrl+Shift+W |
| Agent suivant qui attend une réponse | Ctrl+Shift+J (Ctrl+J est un caractère utile dans un shell) |
| Vue d'ensemble des agents | Ctrl+Shift+A |
| Ouvrir le diff du worktree | Ctrl+Shift+G |
| Fichier modifié suivant / précédent (diff) | Alt+↓ / Alt+↑ |
| Tableau de tâches | Ctrl+Shift+K |
| Onglet n | Alt+1…9 |
| Masquer/afficher la barre latérale | Ctrl+Shift+B |
| Masquer/afficher le panneau de contexte | Ctrl+Alt+Shift+B |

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

- Contraste du texte d'au moins 4.5:1 (WCAG AA) dans les trois thèmes fournis ; on le vérifie dans les tests e2e (axe-core).
- Focus clavier toujours visible (contour `--accent` de 2 px).
- Tous les composants interactifs sont construits sur Radix (rôles ARIA, navigation au clavier).

## 7. Intégration KDE Plasma

- Fichier `.desktop` + icône. Les actions rapides « Nouvel agent » et « Vue d'ensemble » dans le menu du lanceur sont prévues après la v1.
- Tray (StatusNotifierItem) avec un badge pour les agents en attente.
- Notifications freedesktop avec des boutons d'action (« Ouvrir », « Répondre plus tard »). La notification d'erreur qui ouvre le terminal est prévue après la v1.
- Plus tard : un runner KRunner pour ouvrir un projet ou un agent depuis Alt+Espace.

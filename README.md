> Commencé : novembre 2026

<div align="center">

# Workflow Ultimate

Le poste de pilotage de tes agents IA : Claude Code et Codex en parallèle, sur des worktrees Git, sous KDE Plasma.

![Contributors](https://img.shields.io/github/contributors/maximilien-ilic/workflow-ultimate?color=blue)
![Forks](https://img.shields.io/github/forks/maximilien-ilic/workflow-ultimate?color=blue)
![Stars](https://img.shields.io/github/stars/maximilien-ilic/workflow-ultimate?color=yellow)
![Issues](https://img.shields.io/github/issues/maximilien-ilic/workflow-ultimate?color=green)
![Electron](https://img.shields.io/badge/electron-45-47848F)
![TypeScript](https://img.shields.io/badge/typescript-strict-3178C6)
![CI](https://github.com/maximilien-ilic/workflow-ultimate/actions/workflows/ci.yml/badge.svg?branch=main)
![License](https://img.shields.io/badge/license-MIT-green)

![La ville Lac Rouge : une mascotte par session d'agent](docs/images/ville.png)

</div>

---

## Table des matières

1. [À propos du projet](#à-propos-du-projet)
   - [Construit avec](#construit-avec)
2. [Pour commencer](#pour-commencer)
   - [Prérequis](#prérequis)
   - [Installation](#installation)
3. [Utilisation](#utilisation)
   - [Raccourcis](#raccourcis)
   - [Lanceur rapide et AppImage](#lanceur-rapide-et-appimage)
4. [Comment ça marche](#comment-ça-marche)
5. [Organisation du code](#organisation-du-code)
6. [Feuille de route](#feuille-de-route)
   - [Où en est le projet](#où-en-est-le-projet)
7. [Contribuer](#contribuer)
   - [Vérifier et empaqueter](#vérifier-et-empaqueter)
8. [Licence](#licence)
9. [Contact](#contact)
10. [Remerciements](#remerciements)

---

## À propos du projet

Piloter un seul agent IA dans un terminal, c'est simple. En piloter cinq en même temps sur
plusieurs projets, c'est une autre histoire : quel agent travaille ? Lequel attend une réponse ?
Lequel a fini ? Dans quel dossier ? Où est son diff ? Les onglets de terminal ne le disent pas.

Workflow Ultimate est une application de bureau pour Linux et KDE Plasma 6 qui réunit les projets
Git, les worktrees et les sessions **Claude Code** et **Codex** au même endroit. Elle est pensée
pour une seule personne, au clavier d'abord.

![La vue d'ensemble des agents](docs/images/vue-ensemble.png)

**Ce que sait faire Workflow Ultimate :**
- Passer d'un projet ou d'un worktree à l'autre au clavier, avec une palette de commandes (Ctrl+Shift+P)
- Lancer Claude Code ou Codex dans le worktree sélectionné en une action, avec un prompt initial facultatif (plusieurs sessions possibles dans un même worktree), et reprendre une session existante
- Afficher l'état de chaque agent (démarrage, travaille, attend une réponse, terminé, erreur) dans une vue d'ensemble et dans la barre latérale ; le tray KDE signale les agents en attente, et des notifications préviennent d'une attente, d'une fin ou d'une erreur quand la fenêtre n'a pas le focus
- Garder des terminaux en onglets et en splits, dont l'historique survit à la fermeture de l'appli et à un plantage de l'interface
- Relire le diff d'un worktree, le commenter, le faire relire par l'autre agent, puis commiter, pousser et ouvrir la PR avec `gh`
- Restaurer un worktree à un point de reprise enregistré à chaque fin de tour d'un agent (un état identique au dernier point n'en crée pas de nouveau)
- Découper un objectif en tâches sur un tableau, envoyer une tâche à un agent (dans le worktree de sa branche), les mettre en file et suivre leur PR et leur CI
- Voir les sessions dans une ville 3D, avec une liste accessible équivalente
- Importer ses projets depuis Orca au premier lancement, sans toucher aux fichiers d'Orca

### Construit avec

- [Electron](https://www.electronjs.org/), [React](https://react.dev/) et [TypeScript](https://www.typescriptlang.org/), assemblés avec [electron-vite](https://electron-vite.org/)
- [Tailwind CSS](https://tailwindcss.com/) et [Radix UI](https://www.radix-ui.com/) pour le style et les primitives accessibles, [Lucide](https://lucide.dev/) pour les icônes
- [xterm.js](https://xtermjs.org/) et [node-pty](https://github.com/microsoft/node-pty) pour les terminaux
- [Monaco](https://microsoft.github.io/monaco-editor/) pour le diff
- [SQLite](https://nodejs.org/api/sqlite.html), via le module `node:sqlite` intégré à Node, pour les données locales
- [three.js](https://threejs.org/) pour la ville 3D
- [Zod](https://zod.dev/) pour valider les entrées du renderer côté main
- Les CLI `git` et `gh` lancées comme sous-processus
- [Vitest](https://vitest.dev/), [Playwright](https://playwright.dev/) et [axe-core](https://github.com/dequelabs/axe-core) pour les tests
- [ESLint](https://eslint.org/), [Prettier](https://prettier.io/) et [electron-builder](https://www.electron.build/) pour la qualité et l'empaquetage

---

## Pour commencer

### Prérequis

- Linux avec KDE Plasma 6 (Wayland)
- Node.js 24 ou 26, npm et Git
- Les outils de compilation Python, make et C++ (`base-devel` et `python` sur Arch)
- Pour les fonctions GitHub : [`gh`](https://cli.github.com/), puis `gh auth login`
- Pour lancer un agent réel : la CLI correspondante, `claude` ([Claude Code](https://code.claude.com)) ou `codex`

### Installation

1. Cloner le dépôt et installer les dépendances

   ```sh
   git clone https://github.com/maximilien-ilic/workflow-ultimate.git && cd workflow-ultimate
   npm ci
   node node_modules/electron/install.js
   ```

2. Lancer l'application en développement

   ```sh
   npm run dev
   ```

Au premier lancement, l'application propose un aperçu de l'import Orca si elle détecte un profil.
Tu peux aussi ajouter un dépôt depuis la barre latérale.

Pour obtenir une AppImage et un paquet pacman, voir [Vérifier et empaqueter](#vérifier-et-empaqueter).

---

## Utilisation

Les parcours principaux se font au clavier. Ctrl+Shift+P ouvre la palette de commandes.

### Raccourcis

| Action | Raccourci |
|---|---|
| Ouvrir la palette | Ctrl+Shift+P |
| Choisir un projet ou un worktree | Ctrl+Shift+O |
| Ouvrir un terminal | Ctrl+Shift+T |
| Lancer un agent dans le worktree courant | Ctrl+Shift+N |
| Aller au prochain agent qui attend une réponse | Ctrl+Shift+J |
| Afficher la vue d'ensemble des agents | Ctrl+Shift+A |
| Ouvrir le diff du worktree | Ctrl+Shift+G |
| Ouvrir le tableau de tâches | Ctrl+Shift+K |

Ctrl+Shift+P est réservé à la palette. Pour changer le raccourci d'une autre commande enregistrée,
sélectionne-la dans la palette puis choisis « Modifier le raccourci ». Les raccourcis globaux
(Meta+…, actifs hors de la fenêtre) se règlent dans KDE, dans Configuration système → Raccourcis.
La liste complète est dans [docs/DESIGN.md](docs/DESIGN.md).

### Lanceur rapide et AppImage

Sur KDE Wayland, Meta+Shift+N ouvre le lanceur rapide (une petite fenêtre « prompt → agent » dans
le projet actif) si Plasma a attribué le raccourci. Avec le paquet pacman,
`workflow-ultimate --action agents.quick-launch` ouvre le même lanceur. Avec l'AppImage, passe
`--action agents.quick-launch` au fichier exécutable.

### CLI pour les agents

`workflow-ultimate projects list` (ou `worktrees list`, `worktrees find <url>`, `terminals list`, `terminals read <id>`, `terminals wait <id>`,
`tasks list`, `sessions list`, `context`)
interroge l'appli lancée et imprime du JSON. `sessions send <id> <message> --wait --timeout 600` envoie un message
à un autre agent et attend la fin de son tour. Depuis un agent lancé par l'appli, `context` donne sa
session, son projet et sa tâche ; `browser …` (`tabs`, `open`, `snapshot`, `text`, `click`, `type`, `screenshot`,
`eval`) pilote le navigateur intégré dans les onglets de son projet, et `runs …` (`show`, `ask`, `reply`) pose une
question à un autre worker de son run ou à l'humain, ou y répond ; `gate <question> <option> <option>` ouvre une
porte de décision que seul l'humain tranche dans l'appli, et dont le choix revient à l'agent comme un prompt. `workflow-ultimate --help` détaille les commandes et les codes de sortie.

Pour ajouter son lanceur et ses actions au menu sans gestionnaire d'AppImage, exécute une fois, depuis le dossier de l'AppImage (adapte le numéro de version au nom du fichier) :

```sh
./workflow-ultimate-1.0.0-x86_64.AppImage --install-desktop
```

Relance cette commande si tu déplaces ou remplaces l'AppImage sous un autre nom.

---

## Comment ça marche

```text
projets ──► worktrees ──► agents ──► revue ──► PR
   │            │            │          │        │
   │            │            │          │        └─ CI et fusion depuis le panneau de contexte
   │            │            │          └─ diff, commentaires, relecture par l'autre agent
   │            │            └─ Claude Code ou Codex, un terminal par session, hooks d'état
   │            └─ un dossier de travail par branche, créé ou réutilisé (#12 → feat/12-slug)
   └─ le registre des dépôts, importé d'Orca ou ajouté à la main
```

1. **Des worktrees pour travailler en parallèle.** Un worktree est un dossier de travail git
   attaché à une branche. À l'envoi d'une tâche, l'application crée le worktree de sa branche si
   nécessaire et le réutilise s'il existe déjà, par exemple à un réessai : plusieurs agents peuvent
   avancer sur le même projet sans se marcher dessus. Un lancement manuel réutilise le worktree
   sélectionné et peut y ouvrir plusieurs sessions.
2. **L'état vient des hooks.** Claude Code (`Notification`, `Stop`) et Codex (`notify`) écrivent
   sur un socket local de l'application, qui en tire l'état de chaque agent. Lire la sortie du
   terminal ne sert que de repli. Les terminaux (PTY) tournent dans un processus séparé : ils
   survivent au rechargement de l'interface.
3. **Des points de reprise.** À chaque fin de tour, l'application enregistre l'état du worktree
   dans une référence Git cachée (`refs/wu/checkpoints/<session>/<n>`), sans toucher à la branche,
   à l'index ni au stash. Un état identique au dernier point n'en crée pas de nouveau. La revue
   montre le diff d'un point et restaure le worktree après confirmation explicite.
4. **Une relecture croisée.** « Faire relire » lance l'autre agent en lecture seule sur le diff :
   Codex relit Claude Code et inversement. La sortie du relecteur est validée, puis « Envoyer à
   l'agent » transmet les constats et tes commentaires en un seul lot. Avant un commit ou un push,
   l'application signale aussi les secrets probables, les fichiers `.env` et les tests désactivés.

   ![Le diff d'un worktree, un commentaire et un point de reprise](docs/images/revue.png)

5. **Du ticket à la PR.** Une tâche est envoyée à un agent : l'application crée le worktree de la
   branche (ou le réutilise), un dossier `specs/NNN-slug/` et le prompt. La tâche passe « En revue » quand l'agent a fini et
   qu'une PR existe, puis « Fini » à la fusion. La fusion reste une action explicite, active
   seulement si la CI est verte et la PR fusionnable.

Un processus d'agent ne reçoit qu'un environnement minimal, et l'application ne désactive jamais
le sandbox d'Electron.

---

## Organisation du code

```text
src/
  main/modules/<id>/       logique côté système, un dossier par module
  renderer/modules/<id>/   composants et stores, un dossier par module
  renderer/modules/shell/design.css   les styles du système visuel
  pty-host/                le processus qui garde les terminaux
  preload/                 le pont IPC typé
  shared/                  types et contrats IPC partagés
tests/e2e/                 tests Playwright
docs/                      spec, design, roadmap, orchestration, adr/
.githooks/                 le hook de commit
```

Les modules, avec leur id stable : `shell`, `projects`, `terminals`, `agents`, `review`,
`orchestration`, `city`, `prompts`, `knowledge`, `memory` et `palette`. Chaque module qui a ses
propres règles possède un `AGENTS.md` dans son dossier, côté main, côté renderer ou les deux. Le
tableau de [AGENTS.md](AGENTS.md) indique les côtés concernés.

Les tests unitaires sont posés à côté du code (`foo.ts` → `foo.test.ts`).

Documents de référence :

- [Spécification et critères d'acceptation](docs/SPEC.md)
- [Design et raccourcis](docs/DESIGN.md)
- [Cycle de développement](docs/ORCHESTRATION.md)
- [Roadmap](docs/ROADMAP.md) et [journal des changements](CHANGELOG.md)
- [Décisions d'architecture](docs/adr/) (ADR)

---

## Feuille de route

- [x] Fondations : Electron, React, TypeScript strict, IPC typé, SQLite, CI, AppImage et paquet pacman
- [x] Projets, worktrees et import Orca en lecture seule
- [x] Terminaux xterm.js avec onglets, splits, recherche et scrollback persistant
- [x] Palette de commandes, raccourcis modifiables et raccourcis globaux KDE
- [x] Agents Claude Code et Codex : lancement, reprise, état par hooks, vue d'ensemble, tray et notifications
- [x] Lanceur rapide (Meta+Shift+N)
- [x] Revue : diff Monaco, commentaires, relecture croisée, commit, push, PR, CI et fusion
- [x] Points de reprise et garde-fous avant commit et push
- [x] Tableau de tâches, envoi à un agent, file d'attente et recettes (worktree, agent, tests, PR)
- [x] Prompts : taille de la tâche, choix du modèle et de l'effort, composeur, historique
- [x] Crédits des agents, reprise automatique, prompts programmés et résumé d'absence
- [x] Ville 3D Lac Rouge et liste accessible des sessions
- [x] Thèmes, fonds et effets, suivi du thème KDE
- [x] Carte du projet (graphify) et mémoire de projet (coffre Markdown)
- [x] Création de projet, gabarit minimal, bilan de structure et restructuration avec un agent
- [x] Reprise après plantage, démarrage à froid sous 1,5 s (médiane de 417 ms sur KDE Wayland, profils neufs et cache système conservé), audit d'accessibilité
- [ ] Mode focus, densité d'interface réglable et réglage des ligatures du terminal
- [ ] Images Sixel et iTerm dans le terminal
- [ ] Dictée vocale locale
- [ ] Prompt initial des agents hors de la ligne de commande
- [ ] Modules `browser`, `automations`, `learning` et `plugins`
- [ ] Runner KRunner, autres CLI d'agents (aider, gemini, opencode), usage et coûts des tokens
- [ ] Panneau Mission du projet, briefing du matin et bilan du soir (à l'étude)

Le détail des jalons est dans [docs/ROADMAP.md](docs/ROADMAP.md).

### Où en est le projet

*État au 8 décembre 2026.*

- **La version 1.0.0** est prête : les fonctionnalités de M0 à M5 sont livrées et la recette de
  l'application réelle est faite. La publication (tag, AppImage et paquet) attend le feu vert.
- **La CI.** `typecheck`, `lint`, les tests Vitest, le build et les tests e2e sous Xvfb tournent
  sur chaque PR et sur `main`. `main` est vert.
- **La relecture croisée.** Chaque PR est relue par l'autre agent, Codex pour Claude et Claude
  pour Codex, avant la fusion (voir [ADR-0007](docs/adr/0007-revue-et-fusion.md)). Seul Claude
  fusionne, quand la CI est verte et que la relecture ne laisse aucun point bloquant.
- **Après la v1.** Les corrections de recette et les idées de la feuille de route sont suivies
  dans les [tickets ouverts](https://github.com/maximilien-ilic/workflow-ultimate/issues).

---

## Contribuer

C'est un projet personnel, construit avec des agents. Les pull requests sont les bienvenues ;
pour un gros changement, ouvre d'abord une issue. Un ticket = une branche (`feat/<n>-slug`,
`fix/<n>-slug` ou `chore/<n>-slug`) = une PR qui contient `Closes #n`. On écrit le test qui échoue
d'abord (TDD). Les règles sont dans [AGENTS.md](AGENTS.md), le cycle de travail dans
[docs/ORCHESTRATION.md](docs/ORCHESTRATION.md). Pour une revue Claude Code en lecture seule, utilise
l'agent [reviewer](.claude/agents/reviewer.md).

### Vérifier et empaqueter

Active le hook de commit une fois par clone, depuis la racine du dépôt.

```sh
git config --local core.hooksPath .githooks
```

Les worktrees liés partagent cette configuration. Git cherche le hook dans le worktree où tu
commites. Le hook lance `npm run typecheck`, `npm run lint` et `npm test` sur les fichiers du
worktree. Un échec bloque le commit. Lance Playwright séparément. La vue Revue affiche la sortie
du hook pendant le commit, qui dispose de cinq minutes.

Pour vérifier manuellement et préparer les tests Electron :

```sh
npm run typecheck
npm run lint
npm test
npm run build
```

Lance les tests Electron sans privilèges root. Sous une session graphique, lance
`npm run test:e2e`. En CI, le dépôt utilise Xvfb. Si ton installation d'Xvfb démarre en 640 × 480,
lance `xvfb-run -a -s "-screen 0 1920x1080x24 -noreset" npm run test:e2e` pour que les tests de
découpage disposent d'assez de place (`-noreset` évite que l'affichage se réinitialise entre deux
tests, comme en CI). Les parcours agents utilisent un faux agent local.

`npm run dist` produit l'AppImage et le paquet pacman dans `dist/`. Avec `bsdtar` disponible,
`bash scripts/verify-packages.sh` vérifie la licence MIT et les actions du lanceur dans les deux
artefacts, la dépendance à Git dans le paquet pacman et l'installation du lanceur depuis
l'AppImage. `npm run bench:startup` mesure cinq démarrages dans des profils isolés.

---

## Licence

Distribué sous licence MIT. Voir [LICENSE](LICENSE).

---

## Contact

Maximilien Ilic — [LinkedIn](https://www.linkedin.com/in/maximilien-ilic/) —
[GitHub](https://github.com/maximilien-ilic)

---

## Remerciements

- Orca, dont l'application s'inspire et dont elle importe les projets
- [Claude Code](https://code.claude.com) et [Codex](https://github.com/openai/codex), les agents que l'application pilote et avec lesquels elle est construite
- [Electron](https://www.electronjs.org/), [React](https://react.dev/) et [Vite](https://vite.dev/)
- [xterm.js](https://xtermjs.org/) et [node-pty](https://github.com/microsoft/node-pty), pour les terminaux
- [Monaco](https://microsoft.github.io/monaco-editor/), pour le diff
- [three.js](https://threejs.org/), pour la ville
- graphify, pour la carte du projet
- La méthode ICM et son skill `icm-architect`, pour le bilan et la restructuration des projets
- [KDE Plasma](https://kde.org/plasma-desktop/), la cible de l'application

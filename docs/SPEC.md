# Spec : Workflow Ultimate

> Statut : **validé le 2026-11-22**. Document vivant : on le met à jour avant de changer le code.

## 1. Objectif

Un poste de pilotage d'agents IA personnel, sur le modèle d'Orca, qui tourne sous Linux / KDE Plasma 6 (Wayland).
Il doit permettre de :

- passer d'un projet à l'autre en moins de 2 secondes, au clavier ;
- lancer plusieurs agents (Claude Code, Codex) en parallèle, chacun dans son propre worktree git ;
- savoir d'un coup d'œil quel agent travaille, lequel attend une réponse et lequel a fini ;
- relire et commenter le travail d'un agent sans quitter l'appli (fusion d'une PR depuis le panneau de contexte) ;
- découper un objectif en tâches et les distribuer aux agents.

**Utilisateur** : une seule personne (toi), développeur sous Arch Linux + KDE, qui pilote plusieurs projets à la fois.
**Hors périmètre v1** : le module « apprendre » (cours, notes, révision), le multi-utilisateur, le cloud, Windows/macOS.

## 2. Carte des capacités (modules)

Les ids des modules sont stables : les tickets, les branches et les specs de module y font référence.

| Module id | Responsabilité | Dépend de |
|---|---|---|
| `shell` | Fenêtre Electron, IPC typé, réglages, base SQLite, raccourcis, intégration KDE (tray, notifications) | — |
| `projects` | Registre des repos, état git, création/suppression de worktrees | `shell` |
| `terminals` | PTY (node-pty) + xterm.js, onglets/splits, scrollback persistant | `shell` |
| `agents` | Adaptateurs Claude Code / Codex : lancement dans un worktree, détection d'état, reprise de session | `projects`, `terminals` |
| `review` | Diff d'un worktree, commentaires, commit, push, PR via `gh` | `projects`, `agents`, `prompts` |
| `orchestration` | Tableau de tâches, envoi d'une tâche à un agent, file d'attente, alertes « attend une réponse » | `agents`, `review` |
| `city` | Ville 3D Lac Rouge et liste accessible des sessions | `shell`, `agents`, `projects`, `orchestration`, `review` |
| `prompts` | Évaluation locale de la taille d'une tâche, table taille → modèle et effort par agent, crédits connus | `shell`, `agents` |
| `knowledge` | Carte graphify d'un projet : construction à la demande, reconstruction en arrière-plan après une PR fusionnée, ouverture | `shell`, `projects`, `orchestration` |
| `memory` | Coffre Markdown facultatif par projet, recherche locale et validation des propositions | `projects`, `agents` |
| `palette` | Palette de commandes (Ctrl+Shift+P) : chaque action de l'appli y est exposée | `shell` (chaque module y enregistre ses commandes) |

Ordre de construction : `shell` → `projects`, `terminals`, `palette` → `agents` → `review` → `orchestration` → `knowledge`.

Modules prévus **après la v1** (ne pas coder avant) : `browser` (navigateur intégré),
`automations` (tâches planifiées), `learning`, `plugins` (API d'extension).

## 3. Fonctionnalités v1 et critères d'acceptation

### shell
- « Lac Rouge, jour » est le thème par défaut. « Lac Rouge, nuit », « Ville de nuit », « Sel » et « Crépuscule » sont fournis. « Sakura », « Aurore », « Synthwave », « Phosphore », « Abysses », « Braises », « Pluie néon » et « Automne » ajoutent un fond, un effet, un arrondi ou un habillage. « Néon » (habillage `tube`, fond Nuit), « Verre » (`glass`, fond Reflets), « Plan d’architecte » (`blueprint`, fond Azur) et « HUD » (`hud`, fond Nuit) sont aussi fournis ; les habillages `soft`, `neon`, `crt`, `tube`, `glass`, `blueprint` et `hud` sont des styles de l'application, et ces thèmes respectent le contraste AA comme les autres. L’éditeur permet de créer, dupliquer, modifier en direct, renommer, supprimer, importer et exporter des thèmes JSON. Le choix et les thèmes personnels sont conservés. Un import invalide laisse le thème actif intact. Les thèmes fournis respectent le contraste AA du texte. Un thème personnel peu contrasté déclenche un avertissement.
- L’espace Thèmes propose des fonds peints depuis la palette active : Dérive, Lac, Brume, Paysage flou, Vergers, Aurore, Abysses, Braises, Nuit pluvieuse, Phosphore, Reflets, Nuit et Azur. Par défaut, le thème choisit son fond (sinon le Lac) et son effet. « Horizon néon » est réservé aux thèmes. L’effet (neige, pétales, braises, bulles, pluie, étoiles, feuilles ou aucun) et son intensité sont réglables. Un choix explicite l’emporte sur le thème. Les panneaux et les terminaux ont des opacités réglables, respectivement 78 % et 74 % par défaut. Le mouvement du fond et la neige sont configurables. La neige a de la profondeur (taille, vitesse et opacité selon la distance), un vent lent, des flocons dessinés en étoile au premier plan et aucun tas posé sur les tuiles (30 images par seconde au plus ; environ 0,2 ms par image mesurés). La neige automatique apparaît du 25 novembre au 6 janvier inclus avec les thèmes sans effet propre. Coût mesuré par image à l’intensité par défaut (60 %) : pluie et neige 0,2 ms, étoiles 0,4 ms, pétales, braises, bulles et feuilles 0,5 ms ; fonds vivants 0,25 ms au plus, sauf Aurore (1,6 ms). Les animations s’arrêtent quand la fenêtre est masquée ou si le système demande un mouvement réduit.
- L’accueil s’affiche dans l’Atelier sans terminal. La commande « Ouvrir l’accueil » y donne aussi accès depuis un terminal ou un autre espace. Il présente les agents en attente, les sessions reprenables, les projets récemment sélectionnés et les actions de démarrage avec leurs raccourcis actifs. « Répondre » ouvre le terminal où l’utilisateur saisit sa réponse.
- L'appli démarre en moins de 1,5 s (démarrage à froid, mesuré) et restaure la dernière disposition (projet, onglets, tailles des panneaux).
- L’application empaquetée refuse de démarrer si Chromium reçoit `--no-sandbox`. Elle explique la cause avant de charger un renderer, y compris quand le lanceur AppImage ajoute cette option faute d’espaces de noms utilisateur ou de commande `unshare`.
- Avec « Suivre le thème KDE », l’appli garde le texte et le fond de son propre thème si la paire KDE a un contraste inférieur à 4,5:1. L’accent KDE peut toujours s’appliquer.
- L’application range les réglages sous `$XDG_CONFIG_HOME/workflow-ultimate/` et les données SQLite sous `$XDG_DATA_HOME/workflow-ultimate/`. Par défaut, elle utilise `~/.config` et `~/.local/share` comme racines.
- Le logo de l’arbre rouge et du lac figure dans la barre du haut, le lanceur et le tray KDE (StatusNotifierItem). Le tray affiche un badge quand un agent attend une réponse.
- Notifications natives (freedesktop) quand un agent finit ou attend une réponse et que la fenêtre est sans focus. Un clic affiche son onglet. Le menu du tray permet de couper le son des notifications.
- La commande « Notifications ntfy » règle la publication facultative vers un sujet ntfy auto-hébergé. L’URL doit être en HTTPS, avec HTTP autorisé en loopback. Quand la fenêtre est sans focus, une attente de réponse ou une fin en erreur peut déclencher un POST avec le projet, l’agent et son état, sans le prompt. Un envoi est autorisé toutes les 10 secondes au plus et expire après 5 secondes. Une alerte en attente reste liée au réglage sous lequel elle est née : un changement d’URL ou de jeton, ou une désactivation, l’écarte. Les échecs sont journalisés sans URL ni jeton et sans alerte dans l’interface. Le jeton facultatif est enregistré dans les réglages locaux et n’est jamais renvoyé au renderer.
- **Mode Focus** (#599) : la commande « Mode Focus » (Ctrl+Shift+M, réglable dans la palette) ne laisse affiché que le volet de terminal actif, la quête en cours (agent sélectionné ou tâche en cours, qui est un agent). Le renderer envoie au main le terminal de la quête par le canal additif `shell:focusQuest` (`terminalId` ou `null` à la sortie). Tant que le mode dure, le main retient la notification de fin des agents d’un autre terminal, une seule par session, et la livre à la sortie en une notification groupée (« N agents ont terminé »). Les attentes de réponse, les erreurs, les envois ntfy et le badge du tray ne sont jamais retenus. La quête suit le volet actif. Le mode se quitte par le même raccourci, par le bouton « Quitter le mode Focus », par Échap hors du terminal, le focus revenant au terminal actif, en changeant d’espace ou en rechargeant le renderer ou en fermant la fenêtre (le main livre alors ce qu’il retenait, sans retenir les sessions sans terminal). Dans le terminal, Échap reste transmis à l’agent (`shortcut:` Échap n’y sort pas du mode, à revoir si les utilisateurs le demandent).
- **Raccourcis globaux** (même quand la fenêtre n'a pas le focus) via le portail xdg `GlobalShortcuts`, que KDE supporte (feature Electron `GlobalShortcutsPortal`). Ils apparaissent et se modifient dans Configuration système → Raccourcis. Repli : des actions du `.desktop` / la CLI `workflow-ultimate --action <id>` envoyées à l'instance unique, à lier à un raccourci KDE.
- Si l'appli plante, elle repart sur le même état (les PTY des agents tournent dans un processus séparé et survivent au rechargement de l'interface).

### projects
- Ajouter un repo (glisser-déposer, sélecteur de dossier, ou scan d’un dossier choisi comme `~/orca/projects`).
- Barre latérale : projets → worktrees, avec la branche, le nombre de fichiers modifiés et les commits d'avance ou de retard.
- Les lectures de l’état Git et des diffs du worktree désactivent `core.fsmonitor` pour la durée de la commande.
- Créer un worktree depuis une branche ou un ticket GitHub (`#12` → branche `feat/12-slug`), et le supprimer proprement (alerte s'il reste des changements non commités).
- Dossier des worktrees (#573) : `<workspaces>/<projet>`. Si ce dossier se trouve dans un dépôt Git (lui-même ou un parent contient `.git`, alias résolus), le repli est `<workspaces>/.workflow-ultimate-worktrees/<projet>`. Si le repli est aussi dans un dépôt, la création échoue avec une erreur qui invite à choisir un autre dossier de workspaces ou, depuis « Réimporter depuis Orca », à cocher « Revenir au dossier des workspaces par défaut » (`resetWorkspace`, champ facultatif de `projects:orcaImport`, enregistré comme le dossier importé). Fermer l'aperçu sans confirmer garde le réglage.
- **Créer un projet ou initialiser Git** (#578) : un dossier choisi (sélecteur ou glisser-déposer) qui n'est pas la racine d'un dépôt Git ni un dépôt nu ne produit plus d'erreur : l'appli propose « Initialiser un dépôt Git ici » (`git init -b main`, puis ajout du projet). Si le dossier se trouve déjà dans un dépôt parent (sous-dossier d'un vrai dépôt, ou `.git` que Git ne lit pas), il n'est plus ajouté en silence au dépôt parent : la proposition le signale et offre « Ajouter le dépôt parent » ; l'initialisation d'un dépôt imbriqué exige une confirmation explicite (`allowNested`, vérifiée par le main). « Nouveau projet… » (barre latérale et palette) demande un dossier parent (par défaut le dossier de workspaces configuré, sinon `~/orca/projects`, créé s'il manque) et un nom, crée le dossier, lance `git init -b main`, propose le gabarit minimal (#469 : `AGENTS.md`, `CLAUDE.md`, `docs/SPEC.md`, case cochée par défaut) puis ajoute le projet. Le nom est validé (1 à 100 caractères, ni `/ \ : * ? " < > |` ni caractère de contrôle ou séparateur de ligne, y compris en bord de nom, pas de point en tête ou en fin ; seuls les espaces autour sont retirés). Échap et « Annuler » sont ignorés tant qu'une création est en cours (garde liée à un jeton par création : la fin tardive d'une création précédente ne désarme pas la suivante). Un dossier existant, même vide, n'est jamais réutilisé ni écrasé (`mkdir` sans `recursive`, fichiers du gabarit créés en `wx`) ; Git et le gabarit sont préparés dans un dossier temporaire privé voisin, puis publiés par renommage après réservation de la destination. Si la préparation échoue, seul le dossier temporaire est nettoyé. Si le nettoyage échoue, le message conserve l’erreur initiale et indique le dossier temporaire restant. Rien n'est jamais commité : le gabarit reste non suivi pour relecture (le gabarit de #469 sur branche exige une révision de base, absente d'un dépôt neuf). Le main refuse un lien symbolique comme dossier à initialiser ou comme dossier parent (`lstat` sur ces deux chemins, d'abord normalisés par `path.resolve` : sans `..` ni barre finale, qui ferait suivre le lien, et la même valeur sert jusqu'à l'écriture ; les alias plus haut dans le chemin, comme un `HOME` en lien, restent suivis) et toute entrée `.git` déjà présente à la destination, même illisible pour Git. Chaque appel Git, lectures du registre comprises, passe par `-c core.fsmonitor=false`. Messages explicites pour un dossier existant, des droits insuffisants et un nom invalide. Canaux IPC (additifs) : `projects:inspectFolder` (lecture seule : `git` pour une racine de checkout, `inside` pour un sous-dossier, `bare` ou `plain`, et le dépôt qui contient le dossier), `projects:init`, `projects:newDefaults`, `projects:pickFolder` et `projects:create`. Limite connue : un dossier parent absent qui se trouve dans un dépôt n'est refusé que par le main, sans proposition d'ajouter ce dépôt.

- **Import Orca au premier lancement** : on lit `~/.config/orca/profiles/*/profile-state.db` (SQLite, **lecture seule**, table `profile_state_documents`, domaines `repos`, `worktreeMeta` et `settings.workspaceDir`), on affiche un aperçu (repos, worktrees, dossier de workspaces) et l'utilisateur coche ce qu'il importe. Les worktrees sont revérifiés avec `git worktree list` : ceux qui n'existent plus sont ignorés. On ne touche jamais aux fichiers d'Orca. L'import peut se relancer depuis la palette.

- **Gabarit minimal** (#469) : à l'ajout d'un projet sans `AGENTS.md` ni `CLAUDE.md` (une seule proposition, dans les 24 h qui suivent l'ajout) ou depuis la commande « Proposer le gabarit du projet », l'appli propose, sans rien imposer, `AGENTS.md` (entrée de moins de 60 lignes : où est quoi, commandes, règles dures), `CLAUDE.md` (`@AGENTS.md`), `docs/SPEC.md` (squelette) et `.claude/settings.json` (un hook `PreToolUse` qui lance la commande de test avant un `git commit` d'agent, seulement si elle est détectée dans la branche de base qui recevra le hook, jamais dans le checkout : `npm test` si `package.json` a un script `test`, `cargo test`, `go test ./...` ou `make test`). Le même SHA Git sert à détecter cette commande, à vérifier les fichiers déjà présents sur la base et à créer le worktree. Les fichiers sont lus dans cette révision Git : seuls les fichiers réguliers d'au plus 1 Mio sont lus, les liens symboliques et les tubes nommés sont ignorés. Les gabarits sont des fichiers texte embarqués (`src/main/modules/projects/templates/`). Au clic, l'appli crée une branche `chore/structure-projet` (suffixe `-2`, `-3`… si elle existe) dans un worktree dédié issu de la branche par défaut, y écrit les fichiers absents (jamais d'écrasement : un fichier présent dans le dépôt ou sur la base est ignoré) et les commite. Le dépôt principal n'est ni modifié ni changé de branche ; la PR s'ouvre ensuite depuis le panneau de revue. Si la révision de base ou la présence d’un fichier ne peut pas être vérifiée dans Git, le gabarit ne propose aucun fichier et refuse de créer la branche. Canaux IPC : `projects:templatePreview` (lecture seule) et `projects:templateApply`.

- **Bilan de structure** (#470) : la commande « Bilan de structure du projet » ouvre un panneau, en lecture seule, qui vérifie sept points sur le dépôt : `AGENTS.md` présent et d'au plus 60 lignes (`AGENTS_MAX_LINES`), `CLAUDE.md` contenant `@AGENTS.md`, un `AGENTS.md` dans chaque dossier (2 niveaux au plus, hors dossiers cachés, `docs` et `specs`) d'au moins 50 fichiers suivis (`BIG_FOLDER_FILES`) et sans plus gros sous-dossier, `.claude/settings.json` avec au moins un hook actif qui déclare une action ou une règle de permission non vide dans allow, deny ou ask, `docs/SPEC.md` (ou `SPEC.md`), un vrai dossier `specs/` et un dossier d'ADR (`docs/adr`, `docs/adrs`, `docs/decisions` ou `adr`) contenant au moins un fichier `.md`. Chaque point manquant dont un gabarit existe (les mêmes que #469, plus `specs/README.md`, `docs/adr/0001-record-architecture-decisions.md` et un `AGENTS.md` de dossier) propose « Corriger » : au clic seulement, l'appli crée la branche `chore/structure-<point>` dans un worktree dédié et y commite le fichier, comme pour le gabarit. Un fichier existant mais insuffisant (AGENTS.md trop long, `settings.json` sans règle, `CLAUDE.md` sans pointeur) est signalé sans correction automatique : il n'est jamais réécrit. Le hook n'est proposé que si une commande de test est détectée dans la révision Git de base. La correction recalcule le point et crée son worktree à partir du même SHA. Si la révision de base ne peut pas être résolue, le bilan signale que la vérification n’a pas abouti et retire les corrections automatiques. Le bilan refuse les liens symboliques dans le chemin de la spec ou des ADR. Les fichiers du dépôt ne sont lus que s'ils sont réguliers, de 1 Mio au plus et sans lien symbolique ; chaque point est examiné seul, et une correction ne lit que le sien. L'écriture crée les dossiers un par un et refuse tout lien symbolique ou fichier sur le chemin : rien n'est créé hors du worktree. Canaux IPC : `projects:structureAudit` (lecture seule) et `projects:structureFix` (identifiant du point seulement : le main recalcule les fichiers).
- **Restructurer avec un agent** (#472) : depuis le bilan de structure, le bouton « Restructurer avec un agent » ouvre un panneau qui lance Claude Code ou Codex en lecture seule avec la restriction du relecteur (#424, `restrictedArgs`) : Claude Code garde `--permission-mode plan`, `--restricted`, les seuls outils `Read,Grep,Glob`, aucun serveur MCP et `disableAllHooks` ; Codex garde `--sandbox read-only`, `approval_policy="never"` et `--ephemeral` ; avec un prompt qui reprend la méthode ICM, mode Restructure (inventaire sans rien toucher, cinq rôles `catalog`, `contract`, `factory`, `product`, `dead`, recherche des référents avant tout déplacement, carte de migration) ; les scripts du skill `icm-architect` ne sont jamais lancés. Le modèle suit la taille du projet (fichiers suivis dans la branche de base : au plus 100 = petit, au plus 1 000 = moyen, au-delà = grand, via la table de `model-routing`). L'agent rend un tableau JSON validé par Zod (`oldPath`, `newPath`, `role`, `referrers` ; au plus 200 lignes, uniquement les fichiers à déplacer) ; l'appli rejette toute carte invalide et revérifie chaque ligne contre la révision de base (jamais le dossier de travail) : ancien chemin = fichier ordinaire suivi (ni lien symbolique ni sous-module), destination absente (à la casse près), pas de chemin absolu, `..` ou `.git`, pas de lien symbolique ni de fichier sur le chemin, pas de chaîne de déplacements ni de doublon, aucune destination qui en recouvre une autre (fichier et dossier du même nom, casse ignorée, dans les deux ordres), référents ordinaires de moins de 1 Mio, textuels et en UTF-8 valide (un référent qui ne l'est pas n'est jamais réécrit : la ligne est refusée avec son nom, à retirer ou à relire à la main ; le BOM et les fins de ligne sont conservés). Le main garde la carte analysée avec le SHA de la branche de base et le projet, sous un identifiant opaque (`planId`) valable 30 minutes, à usage unique et borné à 20 analyses : `projects:restructureApply` ne reçoit que ce `planId` et des index de lignes uniques de cette carte, refuse tout identifiant inconnu, expiré, déjà appliqué ou d'un autre projet et toute sélection hors de la carte avant de créer le worktree, refuse aussi si la base a bougé depuis l'analyse, et exige que chaque destination soit libre au moment du `git mv`. Les référents sont relus dans le worktree par une ouverture sans lien symbolique (`O_NOFOLLOW`), bornée à 1 Mio (octets réellement lus compris) et contrôlée sur le descripteur ouvert, puis décodés en UTF-8 strict ; un inode partagé par un lien physique (`st_nlink` > 1) est refusé. Ils sont réécrits sans jamais modifier l'inode lu : le nouveau contenu va dans un fichier temporaire du même dossier, renommé par-dessus après avoir relu le fichier par un nouveau descripteur, avant d'écrire le temporaire puis juste avant le renommage : `dev`, `ino`, taille, `mtime`, empreinte SHA-256 du contenu et un seul lien doivent être identiques à la lecture, sinon rien n'est écrit. Une édition faite entre cette dernière relecture et le renommage reste perdue (`shortcut:`) : le worktree est créé par l'appli et personne d'autre n'y écrit, à revoir si l'appli écrit un jour dans un worktree partagé. Une ligne `dead` est toujours rangée dans `_archive/<ancien chemin>` : rien n'est supprimé. L'utilisateur coche chaque ligne (aucune n'est cochée par défaut) ; au clic sur « Appliquer et ouvrir la PR », le main revérifie les lignes cochées, crée la branche `chore/restructure-icm` (suffixe `-2`, `-3`…) dans un worktree dédié issu de la branche par défaut, y déplace les fichiers (`git mv`), met à jour les référents dans le même commit (chemin depuis la racine et liens relatifs explicites ; un nom nu ou un chemin construit par du code reste à relire dans la PR), pousse la branche et ouvre la PR avec le tableau de migration. Si le push ou `gh` échoue, la branche reste à relire et le message s'affiche. Tout échec avant le commit retire la branche et le worktree. Le dépôt principal n'est ni modifié ni changé de branche, et tous les appels Git passent par `-c core.fsmonitor=false`. Les consommateurs hors du dépôt (autres dépôts, tâches planifiées, configurations d'agent) sont inconnus : le panneau et la PR le rappellent. Canaux IPC (additifs) : `projects:restructurePlan` (lecture seule, renvoie `planId` et la carte) et `projects:restructureApply` (`planId` et index des lignes cochées ; le main les rattache à la carte gardée et les revérifie).

### terminals
- Plusieurs terminaux par worktree, en onglets et en splits horizontaux/verticaux.
- « Nouveau terminal » dans la palette et Ctrl+Maj+T ouvrent un onglet dans le dossier de l’onglet actif ou, sans onglet, dans le worktree sélectionné.
- Rendu GPU (addon WebGL de xterm.js), liens cliquables, recherche dans le scrollback, avec un repli si le GPU est indisponible. La prise en charge des images Sixel et iTerm est reportée après la v1.
- Quand un terminal affiche une URL locale (`http(s)://localhost`, `127.0.0.1` ou `[::1]`, avec un port), l'appli garde la dernière par worktree et propose un bouton « Ouvrir <hôte:port> dans le navigateur » sous les onglets. Après vérification du frame demandeur, `shell:openUrl` ouvre directement les URL sans identifiants vers une origine autorisée ou vers l'un de ces trois hôtes locaux écrits littéralement dans l'autorité. Une confirmation est requise dans les autres cas.
- L'appli sauvegarde jusqu'à 10 000 lignes par terminal toutes les cinq secondes quand le contenu change et à la fermeture de la fenêtre. Elle restaure les onglets et splits, affiche « session restaurée » et ouvre un nouveau shell dans le dernier dossier sauvegardé. Les fichiers d'historique (permissions 0600) sont supprimés quand on ferme leur volet.

### agents
- Lancer Claude Code ou Codex dans un worktree en 1 action (palette ou bouton), avec un prompt initial facultatif.
- Meta+Shift+N ouvre le lancement rapide dans le projet actif. Entrée envoie le prompt à Claude Code ou Codex dans le worktree actif ou dans une nouvelle branche. Au démarrage à froid, le lanceur reprend la dernière sélection enregistrée. Si elle n’a plus de worktree, le lanceur demande de choisir parmi les worktrees disponibles. Échap ferme la fenêtre. Si Plasma demande une confirmation, accepter l’attribution du raccourci. Repli : `workflow-ultimate --action agents.quick-launch`.
- L’espèce et la tenue du portrait sont les mêmes dans la ville, la barre latérale, les onglets, l’en-tête et les notifications. Les vues hors ville utilisent des images fixes.
- État de chaque agent : `démarrage`, `travaille`, `attend une réponse`, `terminé`, `erreur`. Il vient des hooks des CLI (Claude Code : `Notification`/`Stop` ; Codex : `notify`), qui écrivent sur un socket local de l'appli. Lire la sortie du terminal sert seulement de repli.
- Seul le gestionnaire du terminal signale la sortie du processus PTY.
- Dans le terminal Codex, Entrée fait passer une session terminée à « travaille ». Les retours à la ligne contenus dans un collage entre délimiteurs restent des modifications du brouillon, même si le collage est transmis en plusieurs morceaux.
- Un processus d’agent (session, planificateur ou interrogation de Codex pour les modèles) reçoit un environnement minimal : `PATH`, `HOME`, `DISPLAY`, `WAYLAND_DISPLAY`, `DBUS_SESSION_BUS_ADDRESS`, `LANG`, `TERM`, `SSH_AUTH_SOCK`, `GH_TOKEN`, `GITHUB_TOKEN`, `SHELL`, `USER`, `LOGNAME`, `TMPDIR`, `EDITOR`, `VISUAL`, `XDG_*`, `LC_*`, les variables d’appli `WU_AGENT_SOCKET`, `WU_SESSION_ID`, `WU_CLAUDE_BIN`, `WU_CODEX_BIN` et les clés de son seul fournisseur (`ANTHROPIC_*`/`CLAUDE_*` pour Claude Code, `OPENAI_*`/`CODEX_*` pour Codex). Le terminal interactif garde son environnement habituel.
- Reprendre une session existante (`claude --resume`, `codex resume`).
- Vue d’ensemble : les agents aux volets ouverts apparaissent dans des cartes avec leur portrait, leur état et leur durée depuis le lancement, les cinq dernières lignes du terminal et un accès à celui-ci. Les agents en attente apparaissent en premier. Échap ferme la vue et rend le focus au contrôle précédent.
- Points de reprise : à chaque fin de tour (hook `Stop` / `notify`), l’appli enregistre l’état du worktree de la session (fichiers suivis et non suivis non ignorés) dans `refs/wu/checkpoints/<session>/<n>`. La file de la session attend la fin de la capture, même si elle échoue. Elle passe par un index temporaire (`GIT_INDEX_FILE`), `git commit-tree` et `git update-ref` : la branche, l’index réel et le stash ne sont jamais touchés, et un état identique au dernier point n’en crée pas de nouveau. Chaque commande git désactive `core.fsmonitor`. Seuls les `MAX_CHECKPOINTS` (20) points les plus récents d’une session sont conservés. La revue liste les points de la session du worktree, montre le diff entre le point et l’état actuel et restaure le worktree à un point, seulement après confirmation explicite, avec une alerte si des changements non enregistrés par un point seraient perdus. La restauration est refusée si un agent est en cours de tour dans le worktree : le contrôle se fait une fois le verrou du dépôt pris, et les lancements, reprises et écritures dans les terminaux de ce worktree sont refusés tant qu’elle dure. Les prompts en file restent en attente jusqu’à la fin de la restauration. Elle est aussi refusée, sans rien écrire, si elle écraserait des fichiers ignorés (par exemple un dossier ignoré à l’emplacement d’un fichier du point) ; elle retire les fichiers ajoutés depuis le point, y compris sous un nouveau nom après un renommage. Elle écrit les fichiers sans toucher à l’index réel : les fichiers restaurés apparaissent alors comme modifications non indexées. Le main vérifie que le worktree demandé est celui de la session enregistrée pour la liste, le diff et la restauration, même après la fermeture de son terminal. Canaux IPC : `checkpoints:list`, `checkpoints:diff`, `checkpoints:restore`.
- Claude Code publie seulement une catégorie d’activité déduite localement de `PreToolUse` lancé en arrière-plan. Les outils de modification et de lecture ou recherche et les commandes de test explicitement reconnues, avec des arguments simples, donnent `code`, `review` et `tests`. Les autres donnent `other`. Aucun détail de l’outil n’est transmis ni conservé. L’activité reste en mémoire pendant l’état « travaille » et expire après 10 minutes pour les tests et 60 secondes pour les autres catégories. Codex et les sessions sans hook d’activité conservent le comportement existant.

- Crédits : Codex donne ses fenêtres de quota par `account/rateLimits/read` du serveur local `codex app-server` (interface expérimentale ; en cas d’échec, le quota est « inconnu » avec sa raison). Claude Code les donne par `rate_limits` de la barre d’état, que l’appli ajoute par `--settings` seulement si l’utilisateur n’en a aucune (réglages utilisateur, projet, local ou géré) ; sinon le quota Claude reste « inconnu » et la configuration de l’utilisateur n’est jamais remplacée. Le niveau (suffisants, bas à 80 %, épuisés à 100 %) et les heures de renouvellement s’affichent dans l’Accueil.
- Reprise automatique, au choix et par session : quand le quota est épuisé et que son heure de renouvellement est annoncée, l’utilisateur peut programmer la reprise de la session ouverte. L’appli envoie une seule fois « Continue la tâche en cours. » une minute après l’heure annoncée, et jamais rien d’autre : aucun achat de crédits. Le bouton de l'Accueil n'apparaît que si le quota est épuisé avec une heure annoncée (#567). Elle n’est possible que pour une session « terminée » ou « en erreur » (arrêt sur limite) et rien n’est envoyé si la session a émis un événement ou si l’utilisateur a saisi dans son terminal depuis la programmation ; l’envoi est alors noté en échec avec la raison. À la fermeture de l’appli, le serveur Codex de quota est arrêté et attendu. Elle s’annule jusqu’au début de l’envoi.
- Prompts programmés : un prompt est envoyé à une session ouverte (agent disponible) à l’heure choisie, seulement si l’appli est ouverte. Si la programmation est refusée, le formulaire conserve le brouillon et affiche le motif. Une confirmation efface le texte du brouillon soumis s’il n’a pas été modifié. Une heure manquée (appli fermée, heure tombée pendant la veille de la machine d’après `powerMonitor`, agent occupé) est signalée dans l’Accueil et jamais rattrapée en silence. Un seul essai. Une demande d’annulation après le début de l’envoi est refusée et le résultat de l’envoi est conservé.
  Seules les sessions dont le processus est encore actif sont proposées. Si la session choisie disparaît, le formulaire conserve le texte et l’heure et demande de choisir un destinataire.
- Résumé d’absence : au retour de la fenêtre après au moins 5 minutes, un encart liste les questions, fins, erreurs, PR et résultats de CI survenus pendant l’absence, d’après un journal local conservé 7 jours (SQLite, migration 016).
- L’Accueil liste tous les envois en attente et permet de les annuler, même si leur session est fermée. Parmi les résultats récents des prompts programmés, les envois manqués et leur motif s’affichent en priorité. Il indique l’état et le motif des reprises récentes manquées ou échouées.

### review
- Diff du worktree par rapport à sa base (éditeur Monaco en mode diff), fichier par fichier, avec un raccourci pour passer au fichier modifié suivant.
- Le panneau des points de reprise se rafraîchit après l’enregistrement d’un point et quand le worktree redevient visible. Il conserve la session sélectionnée tant qu’elle figure dans la liste.
- Le diff suit le thème clair ou sombre et les couleurs KDE actives. Un changement de thème s’applique au diff ouvert.
- Commentaires sur les lignes du diff, conservés en SQLite par worktree. Les commentaires en attente sont envoyés en un seul message à un agent disponible du worktree. Leur statut passe à « Envoyé » après confirmation de l’écriture dans le PTY.
- « Faire relire » lance l’autre agent en lecture seule sur le diff du worktree, sans PR. La taille du diff détermine le modèle et l’effort via le routage existant. La sortie JSON est validée avant enregistrement. Les constats hors des lignes modifiées ou sur des fichiers inconnus sont ignorés et comptés. Les commentaires indiquent le relecteur et les constats bloquants. Les constats restent à envoyer. « Envoyer à l’agent » transmet en un lot les constats et les commentaires de l’utilisateur à la session choisie. Claude Code utilise le mode restreint pour limiter ses outils de lecture au worktree. Si le worktree contient le dossier de tâche de sa branche, `spec.md` (20 000 caractères au plus) est joint au prompt comme donnée de référence pour comparer le diff. Avant de lancer le relecteur, l’application contrôle les fichiers .env et les motifs de secrets dans le patch préparé et la spec transmise, y compris les ajouts et suppressions du patch. Si un secret potentiel est détecté, elle bloque le lancement et indique le chemin et le motif sans afficher la valeur. Le diff transmis est limité à 1 Mo et la relecture à 5 minutes.
- Une relecture partielle liste les fichiers omis et leur motif, séparément des constats ignorés. Si tous les fichiers sont omis, le panneau indique pourquoi aucun diff exploitable n’a été envoyé et aucun relecteur ne démarre. Le lecteur écarte notamment les versions de fichier de plus de 2 Mio.
- Commit des fichiers sélectionnés avec un message saisi ou demandé à un agent, push et création de PR (`gh pr create`) depuis l'appli. Le push cible la branche courante et son upstream. Le panneau affiche l'état CI de la PR.
- La commande de commit dispose de cinq minutes pour laisser les hooks Git s’exécuter. Le formulaire indique « Hook en cours » et affiche la sortie récente du hook pendant l’attente.
- Avant un commit dans la revue, l’application inspecte les ajouts des fichiers cochés. Avant un push, elle inspecte les commits à envoyer d’après les références distantes connues localement. Elle signale les motifs courants de secrets (clés privées et jetons GitHub, AWS, OpenAI et Anthropic), les fichiers .env, les nouveaux fichiers de plus de 5 Mo et les marqueurs de test désactivé ou exclusif. Les alertes affichent le chemin et le motif sans reproduire la valeur détectée. Une action explicite permet de poursuivre malgré les alertes. Le formulaire relance l’analyse avant d’envoyer une opération confirmée. Un changement du contenu sélectionné pour le commit, ou de la tête ou de la destination pour le push, exige une nouvelle confirmation.
- Avant toute mutation de la revue, l’application vérifie que le chemin désigne la racine du worktree et partage le dossier Git commun du projet enregistré.
- Si le patch d’un fichier suivi dépasse 16 Mio, la revue signale ce fichier et l’analyse partielle. L’utilisateur doit confirmer le commit ou le push pour poursuivre.
- À l’ouverture de la confirmation de restauration, le canal `checkpoints:prepareRestore` relève l’empreinte de l’arbre avec l’état des changements non sauvés. Le main vérifie cette empreinte sous le verrou de restauration et demande une nouvelle confirmation si elle manque ou si l’arbre a changé.
- Le diff d’un point de reprise limite son aperçu à 200 000 caractères. Quand le texte est écourté, la revue l’indique et affiche la liste des fichiers concernés.
- Le panneau de contexte prépare le titre et la description éditables de la PR à partir du dernier commit et ajoute `Closes #n` si le nom de branche désigne un ticket. La branche doit être poussée avant la création de la PR. Le panneau affiche un lien vers GitHub et rafraîchit les vérifications CI toutes les 30 secondes quand il est visible.
- Le brouillon est restauré après un crash du renderer, par projet, worktree et branche. Une publication réussie efface le brouillon envoyé. Un échec le conserve.
- Le bouton « Fusionner » du panneau de contexte n'est actif que si la CI est verte et la PR fusionnable. La confirmation affiche le SHA de la tête et conserve l’état de CI de cette révision. Si la PR, sa tête ou ses vérifications changent, l’utilisateur doit confirmer à nouveau. Le main revérifie le dépôt du worktree, la CI et la fusionnabilité (canaux `review:mergeState` et `review:mergePr`), lance `gh pr merge --merge --match-head-commit <sha confirmé>` puis relance le suivi des tâches, qui déplace la carte liée vers « Fini » avec ses badges.
- Une branche réutilisée après la fermeture ou la fusion d'une PR propose un nouveau brouillon dès qu'elle n'a plus de PR ouverte.

### orchestration
- Tableau de tâches par projet (À faire / En cours / En revue / Fini), qu'on peut importer depuis les issues GitHub.
- Les cartes indiquent le ticket, l’agent, la branche, la PR et la CI quand ces données sont disponibles. Les informations de PR et de CI viennent de la vérification déjà effectuée pour les transitions de tâches. Le tableau permet de déposer une carte dans une autre colonne ou de la déplacer au clavier.
- Le tableau annonce les refus d'enregistrement et conserve la saisie pour permettre sa correction au clavier.
- « Envoyer à un agent » : crée le worktree, lance Claude Code ou Codex avec le titre, la description, le lien vers la spec et le rappel d’AGENTS.md. Après un lancement réussi, la tâche est liée à la session et passe en « En cours ».
- Dossier par tâche : à l’envoi, l’application crée `specs/NNN-slug/` à la racine du worktree (`NNN` : numéro réservé dans les métadonnées Git locales du projet, en tenant compte des dossiers des worktrees existants ; `slug` : nom de la branche sans son préfixe de type) avec `spec.md` (titre, lien du ticket, description), `plan.md` (modèle à remplir avant de coder) et `progress.md` (première ligne d’état, puis journal court). Un réessai complète les fichiers manquants sans écraser les fichiers existants. Le prompt demande de lire `spec.md`, d’écrire `plan.md`, de tenir `progress.md` et de commiter le dossier avec la PR. La carte de tâche affiche la première ligne de `progress.md` (champ facultatif `progress` de `tasks:cardDetails`). Lecture bornée à 1 Ko, une seule ligne de 120 caractères au plus, sans caractères de contrôle ; aucun lien symbolique n’est suivi (`specs/`, dossier de la tâche et fichier) et seuls les fichiers réguliers sont lus. Le titre d’une tâche modifié après l’envoi ne change pas le dossier, lié à la branche.
- Une tâche liée passe « En revue » quand l’agent a terminé et qu’une PR est ouverte pour sa branche. Elle passe « Fini » à la fusion. L’application vérifie l’état de la PR toutes les 30 secondes.
- « Découper un objectif » (barre du tableau) : l'utilisateur écrit l'objectif, choisit l'agent, et le modèle est proposé selon la taille (module `prompts`). L'agent est lancé en lecture seule dans le dossier du projet (`claude --print --permission-mode plan`, `codex exec --sandbox read-only`) et rend un tableau JSON de tâches (titre, description, taille petite, moyenne ou grande, 12 tâches au plus). La sortie est validée par un schéma Zod avant tout affichage ; une sortie invalide affiche « Plan invalide » avec la cause et n'ajoute rien. L'utilisateur édite le titre et la description, retire des tâches, puis valide : seules les tâches validées entrent dans « À faire », en une seule opération, avec la taille estimée en label `size:S|M|L`. Canaux IPC `tasks:plan` (propose, n'écrit rien) et `tasks:addPlanned` (ajoute). Au bout de 5 minutes, l’appel s’arrête et le panneau indique que l’agent en lecture seule a dépassé le délai imparti. L’appel n’est pas annulable avant.
- Le tableau affiche la file d’attente et permet de la réordonner au clavier. Le réglage du nombre d’agents simultanés (3 par défaut) reporte les nouveaux envois jusqu’à ce qu’une place se libère.
- « Corriger cette erreur » prépare un prompt, sans l’envoyer, depuis les vérifications CI en échec de la PR du worktree (bouton du panneau de PR) ou depuis la sélection du terminal actif (commande de la palette). Le prompt s’ouvre dans la vue d’ensemble des agents, où l’utilisateur le relit puis l’envoie.
- Envoi à plusieurs agents : la vue d’ensemble permet de cocher des agents et d’envoyer le même prompt. Le nombre d’agents est confirmé avant l’envoi, et le résultat s’affiche par agent : envoyé, en file ou refusé. Un agent fermé ou en erreur est refusé. Après réception des résultats, le brouillon soumis est effacé s’il est resté intact et si aucun agent n’a refusé l’envoi.
  Si tous les volets se ferment pendant l’envoi, la vue affiche les résultats des destinataires initiaux ou l’erreur d’envoi dès qu’un volet d’agent est rouvert.
- File « quand il a fini » par agent, conservée en base : chaque prompt est visible, modifiable, réordonnable et retirable. Un seul prompt part par fin de tour. Rien n’est écrit tant que l’agent travaille, attend une autorisation ou une réponse, ou après une erreur. Le prompt est écrit comme un collage unique, sans caractères de contrôle.
- Recettes : depuis une tâche à faire, « Lancer la recette » enchaîne worktree, agent, tests (`npm test`) puis pull request (poussée de la branche et PR avec `Closes #n`). Chaque étape est visible dans le tableau et la recette peut être arrêtée puis reprise à l’étape interrompue. Les tests exigent un worktree propre et le même commit avant et après leur exécution. La publication utilise le SHA validé et vérifie que la branche distante de la PR correspond à ce SHA. Le premier push enregistre le suivi de branche même si le refspec de fetch est limité, sans élargir ce refspec. Une révision locale changée ou une validation perdue au redémarrage ramène la recette à l’étape des tests. Un échec arrête la recette. Une recette ne fusionne jamais une PR. La fusion reste une action explicite du panneau de contexte. Une recette en cours au redémarrage est marquée arrêtée. À la reprise, une session absente doit être rouverte. Si Codex n’a pas encore enregistré son identifiant, la recette demande une nouvelle confirmation avant de mettre en file une session dans le même worktree, sans retirer le travail existant.

### city
- La ville représente les sessions dont le terminal vit ou dont le volet est ouvert. La liste les conserve toutes et la scène affiche au plus 30 mascottes, en priorité celles qui attendent, sont en erreur ou travaillent. Chaque session garde son espèce, avec une tenue rouge pour Claude Code et bleue pour Codex.
- Un chantier par worktree. Par défaut, les agents qui travaillent ou sont en erreur se tiennent devant leur chantier, ceux en attente rejoignent la place et ceux qui ont terminé vont à l’auberge.
- Après 3 secondes de stabilité de la destination, un agent qui lance des tests rejoint l’observatoire et un agent qui relit rejoint le phare. Les autres activités ramènent au chantier. La coupole et la lumière de l’observatoire s’animent pour les tests, et le faisceau du phare s’allume pour la revue. La perte d’activité ou un changement d’état reprend immédiatement la destination habituelle.
- La lanterne du phare et le port représentent les PR ouvertes et fusionnées. Une PR fusionnée correspond au commit de tête du worktree.
- Chaque mascotte porte un badge : icône du métier selon l’espèce, nom court (la tâche liée, sinon l’espèce), métier, Claude Code ou Codex, et l’état en icône et en texte. Le modèle n’est pas affiché tant que l’application ne le connaît pas. Les badges et leurs bulles passent par `pin-layout.ts` et ne se recouvrent pas.
- Une bulle automatique affiche une phrase courte et fixe selon l’état et l’activité réels, jamais le contenu du terminal. « Attend une réponse » affiche une bulle neutre et, comme l’erreur, passe avant les notes.
- L’utilisateur ajoute et retire des bulles depuis la fiche (note, rappel, bravo, pensée, 60 caractères). Elles sont conservées par session en SQLite (`agent_bubbles`, supprimées avec la session), affichées en texte brut et jamais envoyées à un agent. La dernière note s’affiche quand l’agent n’attend pas et n’est pas en erreur.
  Chaque fiche conserve le texte et le type de son brouillon quand l’utilisateur change de session. Après un ajout réussi, le texte soumis est effacé si le brouillon est resté intact. Un refus le conserve et affiche un message sur la fiche.
- La fiche de la mascotte et la liste accessible affichent l’état, l’activité connue, la tâche et le worktree. La fiche ouvre le terminal associé s’il est disponible.
- Les états de PR s’affichent au fil des réponses de GitHub. Lors d’un changement de l’inventaire, les worktrees dont le projet, le chemin et la branche restent identiques conservent le dernier état reçu. Les états des worktrees supprimés ou de leurs anciennes branches disparaissent immédiatement.
- Le rendu 3D suit le thème à chaud, respecte le mouvement réduit et peut être mis en pause. Il est chargé à l’ouverture de la ville et libéré à sa fermeture. La liste fonctionne aussi sans WebGL.

### prompts
- Évaluation locale, sans appel à un modèle, de la taille d'une tâche : petite, moyenne, grande ou critique. Les signaux sont bornés (longueur, critères, contextes `@`, conception, risque, label `size:` de l'issue importée, conservé avec la tâche, migration 013) et la raison est affichée. La taille reste modifiable.
- Le composeur propose six modèles à champs obligatoires, une structuration locale et les contextes du worktree, du terminal et des fichiers choisis. Le contexte `@diff` affiche un extrait de 8 000 caractères au plus et signale la troncature. Tab sélectionne le prochain champ. Ctrl+Entrée envoie dans la session active ou lance l’agent choisi. Le dialogue indique le worktree du destinataire et la source des contextes. Le diff, les tickets et le terminal viennent par défaut du worktree du destinataire ; en choisir un autre est un choix explicite, et un contexte pris par défaut puis devenu étranger au destinataire bloque l’envoi.
- Les réponses rapides sont modifiables et insérées sans touche Entrée dans le terminal. L’historique SQLite des prompts envoyés est désactivable, consultable, recherchable et supprimable, avec une conservation réglable (30 jours par défaut).
- Table de correspondance taille → modèle et effort, modifiable par agent et enregistrée dans les réglages (facultatifs). Claude Code : sonnet/low, sonnet/high, opus/high, opus/xhigh. Codex : la dernière version listée par `codex app-server` (`model/list`) de chaque famille légère, courante, complexe, sinon le modèle par défaut listé, sinon aucun `-m` (jamais de nom inventé).
- Le choix est proposé dans « Envoyer à un agent », le lancement rapide et le menu de lancement du projet (taille seule, le modèle est résolu pour l'agent cliqué). Il est passé au lancement : `--model` et `--effort` (Claude Code), `-m` et `model_reasoning_effort` (Codex). Une session reprise ou déjà ouverte n'est jamais changée.
- Les crédits de chaque agent (suffisants, bas, épuisés) sont déclarés dans le panneau. L'appli propose alors l'autre agent ou une taille plus basse, sans jamais l'appliquer en silence. Un panneau n'enregistre que le champ qu'il modifie (canal `prompts:patchRouting`, fusionné par le main dans la table enregistrée) : deux panneaux ouverts ne s'effacent pas mutuellement.
- Le modèle, l'effort, la taille et le nombre de réessais sont conservés avec la session (SQLite, migration 015), sans rien envoyer ailleurs. Le modèle s'affiche sur la carte de tâche, dans la fiche et sur le badge de la ville quand il est connu.

### knowledge
- Les commandes « Construire la carte du projet » et « Ouvrir la carte du projet » (palette) agissent sur le projet sélectionné. La construction lance `graphify extract <projet> --code-only` puis `graphify cluster-only --no-label` (pas d'appel à un modèle), sans jamais écrire dans le repo ni dans son `graphify-out/` : la sortie va dans `$XDG_DATA_HOME/workflow-ultimate/knowledge/<id du projet>/`. L’application refuse une destination située dans le dépôt, y compris via un lien symbolique.
- `graphify` est lancé par `execFile` (arguments en tableau) avec un délai global de 10 minutes pour la construction, vérification de version et récupération éventuelle de la source comprises. `WU_GRAPHIFY_BIN` remplace l'exécutable. S'il est absent, l'appli le dit clairement (installation : `uv tool install graphifyy`) et ne fait rien d'autre.
- Une seule construction à la fois dans toute l’appli. Deux demandes manuelles pour le même projet partagent la construction en file ou en cours. Les reconstructions automatiques partagent une demande encore en file et récupèrent la source au démarrage.
- Quand une PR liée à une tâche passe à MERGED (détecté par le suivi des tâches), la carte du projet est reconstruite en arrière-plan avec `nice -n 19`, depuis une copie temporaire de la branche par défaut récupérée depuis `origin`, seulement si elle existe déjà. Un échec est journalisé sans alerte.
- Ouvrir la carte lance `graph.html` dans le navigateur système (`GRAPH_REPORT.md` à défaut). Sans carte, l'appli demande de la construire.

### palette
- Ctrl+Shift+P ouvre la palette ; recherche floue sur les commandes, projets, worktrees, sessions et tâches.
- Chaque action a un raccourci modifiable, et les raccourcis apparaissent dans la palette.
- Un texte précédé de `?` (« ?migration ») cherche dans les journaux de Claude Code (`~/.claude/projects/*/*.jsonl`), de Codex (`~/.codex/sessions`) et le scrollback sauvegardé de l’appli. Les journaux sont cherchés avec `rg` (ripgrep), sans configuration utilisateur ni suivi des liens symboliques, avec un motif littéral insensible à la casse, une ligne par fichier et un délai de 5 s. Le scrollback est décodé avant la recherche. Une nouvelle recherche annule la précédente. Les 20 résultats les plus récents sont affichés. Chaque résultat affiche l’agent (ou « Terminal »), le projet, la date et un extrait, sans le copier dans l’appli ni dans SQLite (aucune migration). Choisir un résultat montre le volet s’il est ouvert, ou reprend la session de l’appli correspondante. Un journal sans session de l’appli reste listé, marqué « hors de l’appli », et ne se rouvre pas. Si `rg` est absent, la palette l’indique clairement. Au moins 2 caractères.

## 4. Stack technique

| Couche | Choix | Pourquoi |
|---|---|---|
| Appli | Electron (dernière version stable au moment du scaffold) | Les terminaux les plus stables sous Linux/Wayland, la même base qu'Orca. Voir [ADR-0001](adr/0001-electron-react-ts.md). |
| Build | electron-vite | Un seul outil pour les processus main, preload et renderer. |
| UI | React + TypeScript strict | Langage que les agents écrivent le mieux. |
| Style | Tailwind CSS + primitives Radix | Composants accessibles, styles via des tokens (voir `DESIGN.md`). |
| État UI | Hooks React et stores locaux (`useSyncExternalStore`) | Suffisant pour une appli mono-utilisateur, sans dépendance de plus. |
| Terminal | `@xterm/xterm` + addons, `node-pty` | Le standard (VS Code, Orca). |
| Diff/éditeur | Monaco | Mode diff intégré. |
| Données | SQLite via `node:sqlite` (intégré à Node/Electron) | Local, synchrone, sans module natif. Voir [ADR-0002](adr/0002-node-sqlite.md). |
| Git/GitHub | CLI `git` et `gh` lancés comme sous-processus | Pas de réimplémentation : on s'appuie sur des outils éprouvés. |
| Tests | Vitest (unitaires), Playwright pour Electron (e2e) | |
| Paquets | electron-builder : AppImage + paquet pacman | Tu es sur Arch. |
| Gestionnaire de paquets | npm | Déjà installé. node-pty se compile mal avec bun. |

## 5. Commandes

```
npm ci               # installe les dépendances du lockfile (node-pty utilise N-API)
node node_modules/electron/install.js # installe le binaire Electron, comme en CI
git config --local core.hooksPath .githooks # active le hook dans ce clone et ses worktrees
npm run dev          # appli en mode dev, rechargement à chaud
npm run typecheck    # tsc --noEmit sur main, preload et renderer
npm run lint         # eslint . (npm run lint -- --fix pour corriger)
npm test             # vitest run
npm run test:e2e     # playwright test (Electron)
npm run build        # build de production
npm run bench:startup # mesure le démarrage de cinq processus neufs avec des profils isolés
npm run dist         # AppImage + pacman dans dist/
```

## 6. Structure du projet

```
src/
  main/            → processus principal Electron (fenêtres, IPC, cycle de vie)
    modules/<id>/  → logique côté système, un dossier par module id
  pty-host/        → processus séparé qui garde les PTY (il survit au rechargement de l'interface)
  preload/         → pont IPC typé exposé au renderer
  renderer/        → interface React
    modules/<id>/  → composants et stores, un dossier par module id
    ui/            → design system (tokens, composants de base)
  shared/          → types et contrats IPC partagés (aucun import Node ni DOM)
tests/e2e/         → tests Playwright
docs/              → SPEC, DESIGN, ROADMAP, ORCHESTRATION, adr/
.githooks/         → hook de commit Git versionné
.claude/agents/    → définition de la revue Claude Code en lecture seule
```

L’[AGENTS.md racine](../AGENTS.md) donne les consignes communes et pointe vers les fiches courtes des modules qui ont leurs propres invariants. `CLAUDE.md` charge ces mêmes consignes avec `@AGENTS.md`.

Les tests unitaires sont posés à côté du code (`foo.ts` → `foo.test.ts`).

## 7. Style de code

```ts
// src/shared/ipc.ts : un seul contrat, typé, pour toute communication main ↔ renderer
export type IpcContract = {
  'worktree:create': (req: { projectId: string; branch: string }) => Promise<Worktree>;
  'agent:start': (req: { worktreeId: string; kind: AgentKind; prompt?: string }) => Promise<AgentSession>;
};
export type AgentKind = 'claude-code' | 'codex';
```

- TypeScript `strict`, pas de `any` ni de `@ts-ignore` sans commentaire `shortcut:` qui explique la limite.
- Noms : fichiers en `kebab-case.ts`, composants en `PascalCase.tsx`, canaux IPC en `module:action`.
- Toutes les entrées venant du renderer sont validées dans le main (zod) : c'est une frontière de confiance.
- Pas d'abstraction « pour plus tard ». Un deuxième adaptateur d'agent justifie une interface, un seul non.

## 8. Stratégie de test

- **Unitaires (Vitest)** : parsers (état git, état d'agent), stores, contrats IPC. Toute logique non triviale a son test.
- **Intégration** : modules main avec un vrai repo git temporaire et un vrai PTY (pas de mock de git).
- **E2E (Playwright)** : un parcours par module (ajouter un projet, ouvrir un terminal, lancer un faux agent, voir un diff).
  Les agents sont remplacés par un script `fake-agent` qui imite les hooks, pour que la CI ne consomme pas d'API.
- Le hook de commit lance typecheck, lint et la suite Vitest, qui exclut `tests/e2e/`. Activez-le avec la [commande du README](../README.md#vérifier-et-empaqueter).
- La CI (GitHub Actions) lance `typecheck`, `lint`, `test` et `test:e2e` (sous xvfb) sur chaque PR.

## 9. Limites

- **Toujours** : lancer `npm run typecheck && npm run lint && npm test` avant de commiter ; un ticket = une branche = une PR ; mettre à jour la spec si le comportement change.
- **Demander d'abord** : ajouter une dépendance, changer le schéma SQLite, modifier la CI, changer un contrat IPC existant, ajouter un module hors v1.
- **Jamais** : commiter des secrets ou des tokens ; désactiver ou supprimer un test pour passer au vert ; lancer un agent avec des droits élevés (`--dangerously-skip-permissions`) sans action explicite de l'utilisateur dans l'interface.

## 10. Critères de succès v1

1. Une journée de travail complète sans repasser par Orca ni Konsole.
2. 3 agents en parallèle sur 2 projets, avec l'état correct de chacun affiché en moins de 1 s après un changement.
3. Aucune perte de session ni de scrollback après la fermeture et la réouverture de l'appli, ni après un plantage forcé de l'interface (`kill` du renderer).
4. Du ticket GitHub à la PR ouverte sans toucher la souris.
5. CI verte, AppImage installable, démarrage à froid < 1,5 s.

## 11. Décisions prises

- Socle [Electron + React + TypeScript](adr/0001-electron-react-ts.md), [SQLite intégré à Node](adr/0002-node-sqlite.md) et [node-pty sans recompilation pour Electron](adr/0003-node-pty-napi.md).
- Nom officiel [Workflow Ultimate](adr/0004-nom-du-projet.md).
- [Import Orca au premier lancement](adr/0005-import-orca.md), dans `projects`.
- [Raccourcis globaux par le portail xdg](adr/0006-raccourcis-globaux.md), dans `shell`.
- [Revue croisée et CI verte avant fusion](adr/0007-revue-et-fusion.md).
- [Report du design visuel à M5](adr/0008-design-visuel-m5.md).
- [Structure du dépôt pour le travail délégué aux agents](adr/0009-structure-du-depot.md).

## 12. Questions ouvertes

- Aucune pour l'instant.

### Mémoire de projet

Depuis Mémoire, activer un dossier Markdown (par défaut `~/Documents/Obsidian`) et régler le budget.
Chaque projet a son dossier sous `Projets`, identifié par son nom et son UUID. Le graphe et sa liste
affichent les liens wiki. La recherche locale utilise FTS5 en mémoire si disponible et un classement
lexical sinon. Le budget inclut l’enveloppe du contexte, mesurée en octets UTF-8 comme majorant
du nombre de jetons. Les notes sont des citations non fiables subordonnées aux instructions du projet.
Les propositions des agents attendent une validation dans `.propositions` et restent exclues de la recherche.
Après la sortie du PTY de Codex, une proposition du dernier tour peut être reçue une fois dans les 2,5 secondes suivantes, même si l’identifiant du thread est déjà connu.
Si la session a repris entre-temps, ce signal tardif peut livrer la proposition sans agir sur le nouveau PTY, sa file de prompts ou ses points de reprise.

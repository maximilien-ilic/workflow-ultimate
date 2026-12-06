# Workflow Ultimate

Workflow Ultimate réunit les projets Git, les worktrees et les sessions Claude Code et Codex dans une application de bureau pour Linux et KDE Plasma 6.

## Lancer en développement

Installez Node.js 24 ou 26, npm, Git et les outils de compilation Python, make et C++ (`base-devel` et `python` sur Arch). Pour les fonctions GitHub, installez `gh` puis authentifiez-vous avec `gh auth login`. Pour lancer un agent réel, installez la CLI correspondante (`claude` ou `codex`).

```sh
npm ci
node node_modules/electron/install.js
npm run dev
```

Au premier lancement, l’application propose un aperçu de l’import Orca si elle détecte un profil. Vous pouvez aussi ajouter un dépôt depuis la barre latérale.

| Action | Raccourci |
|---|---|
| Ouvrir la palette | Ctrl+Shift+P |
| Choisir un projet ou un worktree | Ctrl+Shift+O |
| Ouvrir un terminal | Ctrl+Shift+T |
| Afficher la vue d’ensemble des agents | Ctrl+Shift+A |
| Ouvrir le tableau de tâches | Ctrl+Shift+K |

Sur KDE Wayland, Meta+Shift+N ouvre le lanceur rapide si Plasma a attribué le raccourci. Avec le paquet pacman, `workflow-ultimate --action agents.quick-launch` ouvre le même lanceur. Avec l’AppImage, passez `--action agents.quick-launch` au fichier exécutable. Pour ajouter son lanceur et ses actions au menu sans gestionnaire d’AppImage, exécutez une fois `./workflow-ultimate-<version>-x86_64.AppImage --install-desktop`. Relancez cette commande si vous déplacez ou remplacez l’AppImage sous un autre nom.

## Vérifier et empaqueter

Activez le hook de commit une fois par clone depuis la racine du dépôt.

```sh
git config --local core.hooksPath .githooks
```

Les worktrees liés partagent cette configuration. Git cherche le hook dans le worktree où vous commitez. Le hook lance `npm run typecheck`, `npm run lint` et `npm test` sur les fichiers du worktree. Un échec bloque le commit. Lancez Playwright séparément. Utilisez Git en ligne de commande pour commiter ce dépôt si le hook dépasse le délai de 10 secondes de la vue Revue.

Pour vérifier manuellement et préparer les tests Electron :

```sh
npm run typecheck
npm run lint
npm test
npm run build
```

Lancez les tests Electron sans privilèges root. Sous une session graphique, lancez `npm run test:e2e`. En CI, le dépôt utilise Xvfb. Si votre installation d’Xvfb démarre en 640 × 480, lancez `xvfb-run -a -s "-screen 0 1920x1080x24" npm run test:e2e` pour que les tests de découpage disposent d’assez de place. Les parcours agents utilisent un faux agent local.

`npm run dist` produit l’AppImage et le paquet pacman dans `dist/`. Avec `bsdtar` disponible, `bash scripts/verify-packages.sh` vérifie la licence MIT et les actions du lanceur dans les deux artefacts, la dépendance à Git dans le paquet pacman et l’installation du lanceur depuis l’AppImage. `npm run bench:startup` mesure cinq démarrages dans des profils isolés.

## Documents de référence

- [Spécification et critères d’acceptation](docs/SPEC.md)
- [Design et raccourcis](docs/DESIGN.md)
- [Cycle de développement](docs/ORCHESTRATION.md)

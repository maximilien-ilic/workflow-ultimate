# AGENTS.md

Appli de bureau Electron + React + TS pour piloter des agents IA sous KDE Plasma. Lire avant de coder :

1. [Spec](docs/SPEC.md) pour le périmètre, la stack et les critères.
2. [Design](docs/DESIGN.md) pour les tokens, la disposition et les raccourcis.
3. [Orchestration](docs/ORCHESTRATION.md) pour le cycle de travail et [ADR](docs/adr/) pour les décisions.

## Consignes par module

| Module | Main | Renderer |
| --- | --- | --- |
| agents | [AGENTS.md](src/main/modules/agents/AGENTS.md) | [AGENTS.md](src/renderer/modules/agents/AGENTS.md) |
| browser | [AGENTS.md](src/main/modules/browser/AGENTS.md) | [AGENTS.md](src/renderer/modules/browser/AGENTS.md) |
| city | — | [AGENTS.md](src/renderer/modules/city/AGENTS.md) |
| knowledge | [AGENTS.md](src/main/modules/knowledge/AGENTS.md) | — |
| memory | [AGENTS.md](src/main/modules/memory/AGENTS.md) | [AGENTS.md](src/renderer/modules/memory/AGENTS.md) |
| orchestration | [AGENTS.md](src/main/modules/orchestration/AGENTS.md) | [AGENTS.md](src/renderer/modules/orchestration/AGENTS.md) |
| palette | [AGENTS.md](src/main/modules/palette/AGENTS.md) | [AGENTS.md](src/renderer/modules/palette/AGENTS.md) |
| projects | [AGENTS.md](src/main/modules/projects/AGENTS.md) | [AGENTS.md](src/renderer/modules/projects/AGENTS.md) |
| prompts | [AGENTS.md](src/main/modules/prompts/AGENTS.md) | [AGENTS.md](src/renderer/modules/prompts/AGENTS.md) |
| review | [AGENTS.md](src/main/modules/review/AGENTS.md) | [AGENTS.md](src/renderer/modules/review/AGENTS.md) |
| shell | [AGENTS.md](src/main/modules/shell/AGENTS.md) | [AGENTS.md](src/renderer/modules/shell/AGENTS.md) |
| terminals | [AGENTS.md](src/main/modules/terminals/AGENTS.md) | [AGENTS.md](src/renderer/modules/terminals/AGENTS.md) |

## Règles

- Un ticket = une branche `feat/<n>-slug`, `fix/<n>-slug` ou `chore/<n>-slug` = une PR qui contient `Closes #n`.
- TDD : écrire le test qui échoue d'abord. `npm run typecheck && npm run lint && npm test` doivent passer avant chaque commit.
- Activez le [hook Git](README.md#vérifier-et-empaqueter) pour lancer typecheck, lint et tests Vitest avant chaque commit.
- Pour une revue Claude Code en lecture seule, utilisez [reviewer](.claude/agents/reviewer.md).
- Le code va dans `src/{main,renderer}/modules/<module-id>/`, avec les ids de module de la spec uniquement.
- Le plus petit changement qui résout tout le ticket ; pas d'abstraction ni d'option non demandée.
- Un raccourci avec une limite connue porte un commentaire `// shortcut: <la limite>, <quand l'améliorer>`.
- Demander avant : d'ajouter une dépendance, de changer le schéma SQLite, la CI ou un contrat IPC existant.
- Jamais : de secrets dans le code ; de test désactivé ou supprimé pour passer au vert ; de fusion sans CI verte ET relecture de l'autre agent sans point bloquant (seul Claude fusionne, voir docs/ORCHESTRATION.md §5).

## Skills tiers (`.agents/skills/`)

Ce sont des **références**, pas des règles. En cas de désaccord, AGENTS.md, la spec et les ADR priment. Revues de Codex sur #53 :
- Ne jamais lancer les scripts des skills (scaffold, génération) : ils écrasent des fichiers existants.
- Ne jamais désactiver le sandbox dans l'appli elle-même (`webPreferences`, `app.commandLine`), ni lancer des tests en root. Seule exception : `--no-sandbox` passé par un test e2e au processus de test, uniquement parce que le runner CI isolé ne peut pas initialiser le sandbox Chromium, avec un commentaire `shortcut:` (cas de `tests/e2e/single-instance.spec.ts`).
- `shell.openExternal` et les permissions : refus par défaut, avec une liste exacte d'URL ou d'origines autorisées, vérifiées sur le frame qui fait la demande.
- Ne jamais écrire de sessions, cookies ou dumps de débogage dans le repo.

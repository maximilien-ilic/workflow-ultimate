# ADR-0009 · Structure du dépôt pour le travail des agents

- Statut : accepté le 2026-12-05

Les consignes communes tiennent dans l’`AGENTS.md` racine, en moins de 60 lignes. Les modules qui ont des invariants propres ont une fiche de moins de 40 lignes. `CLAUDE.md` charge la racine. Les décisions durables sont consignées dans des ADR distinctes.

Un hook Git versionné lance typecheck, lint et Vitest avant chaque commit depuis un clone où il est activé. Les tests Electron se lancent séparément. Claude Code dispose d’un réviseur avec les seuls outils `Read`, `Grep` et `Glob`.

Source [Ticket #473](https://github.com/maximilien-ilic/workflow-ultimate/issues/473).

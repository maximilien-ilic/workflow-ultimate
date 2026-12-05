# Palette · main

- `session-search.ts` cherche dans les journaux Claude Code et Codex et dans le scrollback. `ipc.ts` annule la recherche précédente à chaque nouvelle demande.
- Gardez les recherches littérales et insensibles à la casse. `rg` ignore la configuration utilisateur et les liens symboliques. Les extraits sont lus à la demande.
- Tests ciblés depuis la racine avec `npm test -- src/main/modules/palette`.

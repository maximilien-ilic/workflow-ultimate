# Terminals · renderer

- `terminal-store.ts` gère les onglets et les splits avec `pane-tree.ts`. `TerminalView.tsx` affiche le flux PTY et dispose les instances xterm au démontage.
- `terminal-history.ts` sérialise le scrollback une fois le terminal prêt. Gardez les limites de taille des messages de sauvegarde.
- Tests ciblés depuis la racine avec `npm test -- src/renderer/modules/terminals`. Après le build, lancez `npm run test:e2e -- terminal-view.spec.ts terminals.spec.ts`.
